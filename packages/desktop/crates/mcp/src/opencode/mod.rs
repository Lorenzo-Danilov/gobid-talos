//! An OpenCode-compatible HTTP server over Zeron, so OpenCode's apps (the desktop app, and on a phone the
//! Rune Web app this server hands out) can drive Zeron's chats.
//!
//! It speaks OpenCode's v2 API (`packages/protocol` in sst/opencode) and its access rules
//! (`packages/server/src/auth.ts`): Basic `opencode:<password>`, where a pairing link's session token
//! stands in for the password. Requests reach Zeron through the same engine client as Zeron's MCP tools.

mod api;
mod auth;
mod convert;
mod events;
mod remote;

pub use remote::{PROVIDERS, Remote, RemoteSettings, load_settings, save_settings};

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bytes::Bytes;
use http_body_util::{BodyExt, Full, combinators::UnsyncBoxBody};
use hyper::body::Incoming;
use hyper::{Method, Request, Response, StatusCode};
use serde_json::{Value, json};

use crate::zeron::Zeron;

pub(crate) type Body = UnsyncBoxBody<Bytes, std::io::Error>;

/// How long a pairing code stays redeemable (OpenCode: 5 minutes).
const PAIRING_TTL: Duration = Duration::from_secs(5 * 60);
/// The version this server reports: the OpenCode API it follows, marked as Zeron's.
const VERSION: &str = concat!("zeron-", env!("CARGO_PKG_VERSION"));

#[derive(Debug, Clone)]
pub struct OpencodeServerConfig {
    pub addr: SocketAddr,
    /// The server password; OpenCode's clients send it as Basic `opencode:<password>`.
    pub password: String,
    /// Where the Rune Web bundle (`index.html`, `boot.js`, `app.js`, `app_bg.wasm`) lives, if served.
    pub web_dir: Option<PathBuf>,
    /// Addresses to put in pairing links and `/api/info` besides the listener's own.
    pub public_urls: Vec<String>,
    /// Browser origins allowed to call the API; empty allows any.
    pub cors: Vec<String>,
}

/// A fresh server password: 16 random bytes, base64url.
pub fn new_password() -> String {
    auth::random_token()
}

pub(crate) struct State {
    pub zeron: Arc<Zeron>,
    /// Zeron's own chat tools (create, send, interrupt, archive), as its MCP server offers them.
    pub tools: Arc<crate::Tools>,
    pub hub: Arc<events::Hub>,
    /// The last model catalog and when it was read; agents can take a while to list theirs.
    #[allow(clippy::type_complexity)]
    pub models: Arc<tokio::sync::Mutex<Option<(std::time::Instant, (Vec<serde_json::Value>, Vec<serde_json::Value>))>>>,
    pub password: String,
    pub web_dir: Option<PathBuf>,
    urls: std::sync::RwLock<Vec<String>>,
    cors: Vec<String>,
    pairing: Mutex<HashMap<String, Instant>>,
}

impl State {
    /// Where this server can be reached, the most useful to another device first.
    pub(crate) fn urls(&self) -> Vec<String> {
        self.urls.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// An address that came up after start (a tunnel, Tailscale serve): it goes first.
    pub(crate) fn add_url(&self, url: String) {
        let mut urls = self.urls.write().unwrap_or_else(|e| e.into_inner());
        urls.retain(|u| *u != url);
        urls.insert(0, url);
    }

    pub(crate) fn issue_pairing(&self) -> (String, u64) {
        let code = auth::random_token();
        let mut codes = self.pairing.lock().unwrap_or_else(|e| e.into_inner());
        codes.retain(|_, at| at.elapsed() < PAIRING_TTL);
        codes.insert(code.clone(), Instant::now());
        (code, PAIRING_TTL.as_secs())
    }

    /// Single use: a code is gone once redeemed or expired.
    pub(crate) fn consume_pairing(&self, code: &str) -> bool {
        let mut codes = self.pairing.lock().unwrap_or_else(|e| e.into_inner());
        codes.remove(code).is_some_and(|at| at.elapsed() < PAIRING_TTL)
    }
}

/// This machine's Tailscale address (from `tailscale ip -4`, when Tailscale is installed) and its
/// address on the local network (the one outgoing traffic would leave from; nothing is sent).
async fn reachable_ips() -> Vec<std::net::IpAddr> {
    let mut ips = Vec::new();
    let mut commands = vec!["tailscale".to_owned()];
    if cfg!(windows) {
        commands.push(r"C:\Program Files\Tailscale\tailscale.exe".to_owned());
    }
    for command in commands {
        let run = tokio::process::Command::new(&command).args(["ip", "-4"]).kill_on_drop(true).output();
        if let Ok(Ok(out)) = tokio::time::timeout(std::time::Duration::from_secs(3), run).await
            && out.status.success()
        {
            ips.extend(String::from_utf8_lossy(&out.stdout).lines().filter_map(|l| l.trim().parse::<std::net::IpAddr>().ok()));
            break;
        }
    }
    if let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0")
        && socket.connect("8.8.8.8:80").is_ok()
        && let Ok(addr) = socket.local_addr()
        && !addr.ip().is_loopback()
        && !ips.contains(&addr.ip())
    {
        ips.push(addr.ip());
    }
    ips
}

/// Serves until the listener fails. Each connection runs on its own task.
pub async fn serve(config: OpencodeServerConfig, zeron: Arc<Zeron>) -> anyhow::Result<()> {
    let (listener, state) = bind(config, zeron).await?;
    accept(listener, state).await;
    Ok(())
}

/// Listens on the configured address and builds the server's state; [`accept`] then serves it.
pub(crate) async fn bind(config: OpencodeServerConfig, zeron: Arc<Zeron>) -> anyhow::Result<(tokio::net::TcpListener, Arc<State>)> {
    let listener = tokio::net::TcpListener::bind(config.addr).await?;
    let local = listener.local_addr()?;
    let mut urls = config.public_urls.clone();
    if local.ip().is_unspecified() {
        // Listening everywhere: the addresses another device can use, Tailscale's first.
        for ip in reachable_ips().await {
            let url = format!("http://{}", std::net::SocketAddr::new(ip, local.port()));
            if !urls.contains(&url) {
                urls.push(url);
            }
        }
        urls.push(format!("http://127.0.0.1:{}", local.port()));
    } else {
        urls.push(format!("http://{local}"));
    }
    let state = Arc::new(State {
        tools: Arc::new(crate::Tools::new(zeron.clone())),
        hub: Arc::new(events::Hub::new()),
        models: Arc::default(),
        zeron,
        password: config.password,
        web_dir: config.web_dir,
        urls: std::sync::RwLock::new(urls),
        cors: config.cors,
        pairing: Mutex::new(HashMap::new()),
    });
    api::warm(state.clone());
    tracing::info!(%local, "OpenCode-compatible server listening");
    eprintln!("server listening on http://{local}");
    Ok((listener, state))
}

pub(crate) async fn accept(listener: tokio::net::TcpListener, state: Arc<State>) {
    loop {
        let (stream, _) = match listener.accept().await {
            Ok(accepted) => accepted,
            Err(error) => {
                tracing::warn!(%error, "opencode server: accept failed");
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            }
        };
        let state = state.clone();
        tokio::spawn(async move {
            let io = hyper_util::rt::TokioIo::new(stream);
            let service = hyper::service::service_fn(move |request| {
                let state = state.clone();
                async move { Ok::<_, std::convert::Infallible>(handle(state, request).await) }
            });
            if let Err(error) = hyper::server::conn::http1::Builder::new().serve_connection(io, service).await {
                tracing::debug!(%error, "opencode server: connection ended");
            }
        });
    }
}

async fn handle(state: Arc<State>, request: Request<Incoming>) -> Response<Body> {
    let path = request.uri().path().to_owned();
    let method = request.method().clone();
    let origin = request.headers().get(hyper::header::ORIGIN).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let cors = |response| cors(response, &state.cors, origin.as_deref());
    if method == Method::OPTIONS {
        return cors(Response::builder().status(StatusCode::NO_CONTENT).body(empty()).unwrap());
    }
    // Pairing links carry their own single-use code instead of credentials.
    if let Some(code) = path.strip_prefix("/auth/connect/") {
        return cors(connect(&state, &request, code));
    }
    if !(path.starts_with("/api/") || path == "/api") {
        return web_asset(&state, &path).await;
    }
    if !auth::authorized(&request, &state.password) {
        return cors(unauthorized(&request));
    }
    cors(api::route(&state, method, &path, request).await)
}

fn connect(state: &State, request: &Request<Incoming>, code: &str) -> Response<Body> {
    let wants_html = request
        .headers()
        .get(hyper::header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|accept| accept.contains("text/html"));
    // A browser opening the link goes to the web app with the code in the fragment; the app redeems it.
    if wants_html {
        return Response::builder()
            .status(StatusCode::FOUND)
            .header(hyper::header::LOCATION, format!("/#pair={}", percent_encode(code)))
            .header(hyper::header::CACHE_CONTROL, "no-store")
            .body(empty())
            .unwrap();
    }
    if !state.consume_pairing(code) {
        return error(StatusCode::UNAUTHORIZED, "UnauthorizedError", "Pairing link expired or already used");
    }
    json_response(StatusCode::OK, &json!({ "token": auth::issue_session(&state.password) }))
}

fn unauthorized(request: &Request<Incoming>) -> Response<Body> {
    let mut response = error(StatusCode::UNAUTHORIZED, "UnauthorizedError", "Authentication required");
    // Like OpenCode: no Basic challenge on browser fetches, which would stall the web app's own sign-in.
    let mode = request.headers().get("sec-fetch-mode").and_then(|v| v.to_str().ok());
    if mode.is_none() || mode == Some("navigate") {
        response
            .headers_mut()
            .insert(hyper::header::WWW_AUTHENTICATE, "Basic realm=\"Secure Area\"".parse().unwrap());
    }
    response
}

async fn web_asset(state: &State, path: &str) -> Response<Body> {
    let Some(root) = state.web_dir.as_ref() else {
        return error(StatusCode::NOT_FOUND, "NotFoundError", "This Zeron server has no web app");
    };
    let key = path.trim_start_matches('/');
    let key = if key.is_empty() { "index.html" } else { key };
    let candidate = root.join(key);
    // Never outside the bundle; anything unknown is the app (it routes in the browser).
    let file = match (candidate.canonicalize(), root.canonicalize()) {
        (Ok(file), Ok(root)) if file.starts_with(&root) && file.is_file() => file,
        _ => root.join("index.html"),
    };
    match tokio::fs::read(&file).await {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(hyper::header::CONTENT_TYPE, mime(&file))
            .header(hyper::header::CACHE_CONTROL, "no-cache")
            .body(full(bytes))
            .unwrap(),
        Err(_) => error(StatusCode::NOT_FOUND, "NotFoundError", "Not found"),
    }
}

fn mime(file: &std::path::Path) -> &'static str {
    match file.extension().and_then(|e| e.to_str()).unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "wasm" => "application/wasm",
        "css" => "text/css; charset=utf-8",
        "json" | "webmanifest" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "otf" => "font/otf",
        "ttf" => "font/ttf",
        _ => "application/octet-stream",
    }
}

fn percent_encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Any origin when none are configured; otherwise only the listed ones (the page's own needs no header).
fn cors(mut response: Response<Body>, allowed: &[String], origin: Option<&str>) -> Response<Body> {
    let allow = if allowed.is_empty() {
        Some("*".to_owned())
    } else {
        origin.filter(|o| allowed.iter().any(|a| a.trim_end_matches('/') == *o)).map(str::to_owned)
    };
    let headers = response.headers_mut();
    let Some(allow) = allow.and_then(|a| a.parse().ok()) else {
        return response;
    };
    headers.insert("access-control-allow-origin", allow);
    headers.insert("access-control-allow-headers", "authorization, content-type, accept".parse().unwrap());
    headers.insert("access-control-allow-methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS".parse().unwrap());
    response
}

pub(crate) fn empty() -> Body {
    Full::new(Bytes::new()).map_err(|never| match never {}).boxed_unsync()
}

pub(crate) fn full(bytes: impl Into<Bytes>) -> Body {
    Full::new(bytes.into()).map_err(|never| match never {}).boxed_unsync()
}

pub(crate) fn json_response(status: StatusCode, value: &Value) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(hyper::header::CONTENT_TYPE, "application/json")
        .body(full(serde_json::to_vec(value).unwrap_or_default()))
        .unwrap()
}

/// OpenCode's error shape: `{ "_tag": ..., "message": ... }`.
pub(crate) fn error(status: StatusCode, tag: &str, message: &str) -> Response<Body> {
    json_response(status, &json!({ "_tag": tag, "message": message }))
}

pub(crate) fn info(state: &State) -> Value {
    json!({
        "version": VERSION,
        "pid": std::process::id(),
        "hostname": std::env::var("HOSTNAME").ok().or_else(|| std::fs::read_to_string("/etc/hostname").ok().map(|h| h.trim().to_owned())),
        "urls": state.urls(),
        "paths": { "tmp": std::env::temp_dir() },
        "capabilities": { "persistentPty": false },
    })
}
