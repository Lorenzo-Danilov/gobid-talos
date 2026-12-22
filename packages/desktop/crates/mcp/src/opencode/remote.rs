//! Remote access for OpenCode's apps, run inside the engine: Zeron's OpenCode-compatible server with the
//! settings OpenCode's own service has (`opencode service set enabled|hostname|port|password|remote|cors`)
//! and the ways a phone can reach it:
//!
//! - the network: listening on `0.0.0.0` (local network and Tailscale addresses);
//! - OpenTunnel: OpenCode's `remote` access, a public HTTPS address through a relay that never sees
//!   plaintext (TLS ends in this process);
//! - Tailscale serve: HTTPS on the tailnet, when Tailscale is installed;
//! - a public URL of one's own (a reverse proxy in front of the port).
//!
//! The settings live in `<data>/opencode-server.json` (mode 0600), the file `zeron opencode serve` reads too.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::task::JoinHandle;

use super::{OpencodeServerConfig, State};
use crate::zeron::Zeron;

/// The apps remote access can serve, by id: what `/remote` and Settings → Devices offer to pick.
pub const PROVIDERS: &[(&str, &str)] = &[("opencode-mobile", "OpenCode Mobile")];

/// OpenTunnel profile Zeron's tunnel lives in, apart from OpenCode's own (`default`).
const TUNNEL_PROFILE: &str = "zeron";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RemoteSettings {
    pub enabled: bool,
    pub provider: String,
    /// Where the server listens: `127.0.0.1` (this computer only) or `0.0.0.0` (the network too).
    pub hostname: String,
    pub port: u16,
    /// OpenCode's clients send it as Basic `opencode:<password>`; pairing links stand in for it.
    pub password: String,
    /// OpenTunnel public HTTPS address (OpenCode's `remote`).
    pub tunnel: bool,
    /// The tunnel's secret subdomain, made once so paired phones keep their address.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub route: Option<String>,
    /// HTTPS on the tailnet through `tailscale serve`.
    pub tailscale: bool,
    pub tailscale_port: u16,
    /// An address of one's own that reaches the port (a reverse proxy, a tunnel run elsewhere).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_url: Option<String>,
    /// Origins browsers may call the API from; empty allows any (the password still guards it).
    pub cors: Vec<String>,
    /// The OpenCode web app's files; `<data>/opencode-web` when unset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_dir: Option<PathBuf>,
}

impl Default for RemoteSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: PROVIDERS[0].0.to_owned(),
            hostname: "127.0.0.1".into(),
            port: 4097,
            password: String::new(),
            tunnel: false,
            route: None,
            tailscale: false,
            tailscale_port: 8443,
            public_url: None,
            cors: Vec::new(),
            web_dir: None,
        }
    }
}

fn settings_file(data_dir: &Path) -> PathBuf {
    data_dir.join("opencode-server.json")
}

/// The saved settings, with a password made (and saved) the first time.
pub fn load_settings(data_dir: &Path) -> RemoteSettings {
    let mut settings: RemoteSettings = std::fs::read(settings_file(data_dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    if settings.password.is_empty() {
        settings.password = super::new_password();
        if let Err(error) = save_settings(data_dir, &settings) {
            tracing::warn!(%error, "remote access: settings not saved");
        }
    }
    settings
}

pub fn save_settings(data_dir: &Path, settings: &RemoteSettings) -> anyhow::Result<()> {
    std::fs::create_dir_all(data_dir)?;
    let file = settings_file(data_dir);
    std::fs::write(&file, serde_json::to_vec_pretty(settings)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

/// 16 lowercase letters and digits: the tunnel's route, so its address can't be guessed.
fn random_route() -> String {
    // A random UUID's hex digits: 64 random bits in the 16 kept.
    uuid::Uuid::new_v4().simple().to_string().chars().filter(|c| *c != '4').take(16).collect()
}

#[derive(Debug, Clone, Default, Serialize)]
struct Reach {
    /// `off`, `starting`, `connecting`, `connected`, `reconnecting`, `failed`.
    state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

impl Reach {
    fn off() -> Self {
        Self { state: "off".into(), ..Self::default() }
    }
}

type Shared<T> = Arc<std::sync::Mutex<T>>;

fn set(slot: &Shared<Reach>, state: &str, url: Option<String>, error: Option<String>) {
    *slot.lock().unwrap_or_else(|e| e.into_inner()) = Reach { state: state.into(), url, error };
}

struct Running {
    state: Arc<State>,
    tasks: Vec<JoinHandle<()>>,
    tailscale_port: Option<u16>,
}

struct Inner {
    settings: RemoteSettings,
    running: Option<Running>,
    error: Option<String>,
}

/// The engine's remote access: starts, stops and reports the server, its tunnel and its links.
pub struct Remote {
    ipc_port: u16,
    data_dir: PathBuf,
    inner: tokio::sync::Mutex<Inner>,
    tunnel: Shared<Reach>,
    tailscale: Shared<Reach>,
}

impl Remote {
    pub fn new(ipc_port: u16, data_dir: PathBuf) -> Arc<Self> {
        let settings = load_settings(&data_dir);
        Arc::new(Self {
            ipc_port,
            data_dir,
            inner: tokio::sync::Mutex::new(Inner { settings, running: None, error: None }),
            tunnel: Arc::new(std::sync::Mutex::new(Reach::off())),
            tailscale: Arc::new(std::sync::Mutex::new(Reach::off())),
        })
    }

    /// At engine start: serves when remote access was left on.
    pub async fn resume(self: &Arc<Self>) {
        let mut inner = self.inner.lock().await;
        if inner.settings.enabled {
            self.start(&mut inner).await;
        }
    }

    /// Applies a change: any of the settings' fields, plus `regeneratePassword: true`. The server restarts
    /// with them (or stops, when turned off).
    pub async fn update(self: &Arc<Self>, patch: Value) -> anyhow::Result<Value> {
        let mut inner = self.inner.lock().await;
        let mut merged = serde_json::to_value(&inner.settings)?;
        if let (Some(target), Some(fields)) = (merged.as_object_mut(), patch.as_object()) {
            for (key, value) in fields {
                if key == "regeneratePassword" || key == "route" {
                    continue;
                }
                if value.is_null() {
                    target.remove(key);
                } else {
                    target.insert(key.clone(), value.clone());
                }
            }
        }
        let mut settings: RemoteSettings = serde_json::from_value(merged)?;
        settings.route = inner.settings.route.clone();
        if patch.get("regeneratePassword").and_then(Value::as_bool) == Some(true) || settings.password.is_empty() {
            settings.password = super::new_password();
        }
        settings.public_url = settings.public_url.map(|u| u.trim().trim_end_matches('/').to_owned()).filter(|u| !u.is_empty());
        if !matches!(settings.hostname.as_str(), "127.0.0.1" | "0.0.0.0" | "localhost" | "::" | "::1")
            && settings.hostname.parse::<std::net::IpAddr>().is_err()
        {
            anyhow::bail!("The address to listen on must be an IP address, like 127.0.0.1 or 0.0.0.0");
        }
        if settings.port == 0 {
            anyhow::bail!("The port must be between 1 and 65535");
        }
        if !PROVIDERS.iter().any(|(id, _)| *id == settings.provider) {
            anyhow::bail!("Unknown provider: {}", settings.provider);
        }
        save_settings(&self.data_dir, &settings)?;
        inner.settings = settings;
        self.stop(&mut inner).await;
        if inner.settings.enabled {
            self.start(&mut inner).await;
        }
        drop(inner);
        Ok(self.status().await)
    }

    /// Everything the settings screen shows.
    pub async fn status(&self) -> Value {
        let inner = self.inner.lock().await;
        let urls = inner.running.as_ref().map(|r| r.state.urls()).unwrap_or_default();
        let web = self.web_dir(&inner.settings).is_some();
        json!({
            "providers": PROVIDERS.iter().map(|(id, name)| json!({ "id": id, "name": name })).collect::<Vec<_>>(),
            "settings": inner.settings,
            "running": inner.running.is_some(),
            "error": inner.error,
            "urls": urls,
            "link": best(&urls),
            "tunnel": *self.tunnel.lock().unwrap_or_else(|e| e.into_inner()),
            "tailscale": *self.tailscale.lock().unwrap_or_else(|e| e.into_inner()),
            "web": web,
        })
    }

    /// A single-use pairing code (5 minutes) and the link a phone opens, with its QR code: one string
    /// per row, `1` for a dark module.
    pub async fn pair(&self) -> anyhow::Result<Value> {
        let inner = self.inner.lock().await;
        let running = inner.running.as_ref().ok_or_else(|| anyhow::anyhow!("Remote access is off"))?;
        let urls = running.state.urls();
        let base = best(&urls).ok_or_else(|| anyhow::anyhow!("No address for the phone yet"))?;
        let (code, expires_in) = running.state.issue_pairing();
        let link = format!("{}/auth/connect/{code}", base.trim_end_matches('/'));
        let links: Vec<String> = urls.iter().map(|u| format!("{}/auth/connect/{code}", u.trim_end_matches('/'))).collect();
        Ok(json!({
            "code": code,
            "expiresIn": expires_in,
            "link": link,
            "links": links,
            "local": is_loopback(&base),
            "qr": qr_rows(&link)?,
        }))
    }

    fn web_dir(&self, settings: &RemoteSettings) -> Option<PathBuf> {
        let dir = settings.web_dir.clone().unwrap_or_else(|| self.data_dir.join("opencode-web"));
        dir.join("index.html").is_file().then_some(dir)
    }

    async fn start(self: &Arc<Self>, inner: &mut Inner) {
        inner.error = None;
        if inner.settings.tunnel && inner.settings.route.is_none() {
            inner.settings.route = Some(random_route());
            if let Err(error) = save_settings(&self.data_dir, &inner.settings) {
                tracing::warn!(%error, "remote access: tunnel route not saved");
            }
        }
        let settings = inner.settings.clone();
        let addr = match format!("{}:{}", settings.hostname, settings.port).parse::<std::net::SocketAddr>() {
            Ok(addr) => addr,
            Err(_) => std::net::SocketAddr::from(([127, 0, 0, 1], settings.port)),
        };
        let config = OpencodeServerConfig {
            addr,
            password: settings.password.clone(),
            web_dir: self.web_dir(&settings),
            public_urls: settings.public_url.clone().into_iter().collect(),
            cors: settings.cors.clone(),
        };
        let zeron = Arc::new(Zeron::for_person(self.ipc_port, Some(self.data_dir.clone())));
        let (listener, state) = match super::bind(config, zeron).await {
            Ok(bound) => bound,
            Err(error) => {
                tracing::warn!(%error, port = settings.port, "remote access: server not started");
                inner.error = Some(format!("The server couldn't start on port {}: {error}", settings.port));
                return;
            }
        };
        let mut tasks = vec![tokio::spawn(super::accept(listener, state.clone()))];
        if settings.tunnel
            && let Some(route) = settings.route.clone()
        {
            set(&self.tunnel, "starting", None, None);
            tasks.push(tokio::spawn(run_tunnel(route, settings.port, self.tunnel.clone(), state.clone())));
        }
        let tailscale_port = settings.tailscale.then_some(settings.tailscale_port);
        if let Some(port) = tailscale_port {
            set(&self.tailscale, "starting", None, None);
            tasks.push(tokio::spawn(run_tailscale(port, settings.port, self.tailscale.clone(), state.clone())));
        }
        tracing::info!(port = settings.port, tunnel = settings.tunnel, tailscale = settings.tailscale, "remote access on");
        inner.running = Some(Running { state, tasks, tailscale_port });
    }

    async fn stop(&self, inner: &mut Inner) {
        let Some(running) = inner.running.take() else {
            return;
        };
        for task in running.tasks {
            task.abort();
        }
        if let Some(port) = running.tailscale_port {
            let _ = tailscale(&["serve", &format!("--https={port}"), "off"]).await;
        }
        set(&self.tunnel, "off", None, None);
        set(&self.tailscale, "off", None, None);
        tracing::info!("remote access off");
    }
}

fn is_loopback(url: &str) -> bool {
    let host = url.split("://").nth(1).unwrap_or(url).split(['/', ':']).next().unwrap_or_default();
    host == "localhost" || host.starts_with("127.") || host.is_empty() || host == "["
}

/// The address to give a phone: the first one that isn't this computer's own.
fn best(urls: &[String]) -> Option<String> {
    urls.iter().find(|u| !is_loopback(u)).or_else(|| urls.first()).cloned()
}

fn qr_rows(text: &str) -> anyhow::Result<Vec<String>> {
    let code = qrcode::QrCode::new(text.as_bytes())?;
    let width = code.width();
    let colors = code.to_colors();
    Ok(colors
        .chunks(width)
        .map(|row| row.iter().map(|c| if *c == qrcode::Color::Dark { '1' } else { '0' }).collect())
        .collect())
}

async fn run_tunnel(route: String, port: u16, reach: Shared<Reach>, state: Arc<State>) {
    let client = opentunnel::Client::default();
    // A device's first tunnel takes a while: its certificate is issued now.
    let identity = match client.ensure(TUNNEL_PROFILE).await {
        Ok(identity) => identity,
        Err(error) => {
            tracing::warn!(%error, "remote access: tunnel not created");
            set(&reach, "failed", None, Some(error.to_string()));
            return;
        }
    };
    let routes = [(route.clone(), opentunnel::Route::new(format!("127.0.0.1:{port}")))].into();
    let tunnel = match client.connect(TUNNEL_PROFILE, routes) {
        Ok(tunnel) => tunnel,
        Err(error) => {
            set(&reach, "failed", None, Some(error.to_string()));
            return;
        }
    };
    let url = format!("https://{route}.{}", identity.hostname);
    set(&reach, "connecting", Some(url.clone()), None);
    if let Err(error) = tunnel.ready().await {
        tracing::warn!(%error, "remote access: tunnel didn't attach");
        set(&reach, "failed", Some(url), Some(error.to_string()));
        return;
    }
    state.add_url(url.clone());
    let mut status = tunnel.status_watch();
    loop {
        let now = status.borrow_and_update().clone();
        let word = serde_json::to_value(&now.state).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default();
        let stopped = matches!(now.state, opentunnel::State::Stopped);
        set(&reach, if stopped { "failed" } else { &word }, Some(url.clone()), now.last_error.clone());
        if stopped || status.changed().await.is_err() {
            break;
        }
    }
    // The tunnel handle lives as long as this task: aborting it closes the tunnel.
    drop(tunnel);
}

/// Tailscale's command line: on PATH, in its Windows folder, or (from WSL) the Windows one.
async fn tailscale(args: &[&str]) -> anyhow::Result<String> {
    let candidates = [
        "tailscale",
        r"C:\Program Files\Tailscale\tailscale.exe",
        "/mnt/c/Program Files/Tailscale/tailscale.exe",
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    ];
    let mut last = anyhow::anyhow!("Tailscale isn't installed");
    for command in candidates {
        let run = tokio::process::Command::new(command).args(args).kill_on_drop(true).output();
        match tokio::time::timeout(Duration::from_secs(20), run).await {
            Ok(Ok(out)) if out.status.success() => return Ok(String::from_utf8_lossy(&out.stdout).into_owned()),
            Ok(Ok(out)) => {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_owned();
                return Err(anyhow::anyhow!(if err.is_empty() { "Tailscale refused".to_owned() } else { err }));
            }
            Ok(Err(error)) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Ok(Err(error)) => last = error.into(),
            Err(_) => last = anyhow::anyhow!("Tailscale didn't answer"),
        }
    }
    Err(last)
}

async fn run_tailscale(https_port: u16, port: u16, reach: Shared<Reach>, state: Arc<State>) {
    let serve = tailscale(&["serve", "--bg", &format!("--https={https_port}"), &format!("http://127.0.0.1:{port}")]).await;
    if let Err(error) = serve {
        set(&reach, "failed", None, Some(error.to_string()));
        return;
    }
    let name = tailscale(&["status", "--json"])
        .await
        .ok()
        .and_then(|out| serde_json::from_str::<Value>(&out).ok())
        .and_then(|status| status.pointer("/Self/DNSName").and_then(Value::as_str).map(|n| n.trim_end_matches('.').to_owned()))
        .filter(|n| !n.is_empty());
    let Some(name) = name else {
        set(&reach, "failed", None, Some("Tailscale didn't say this computer's name".into()));
        return;
    };
    let url = if https_port == 443 { format!("https://{name}") } else { format!("https://{name}:{https_port}") };
    state.add_url(url.clone());
    set(&reach, "connected", Some(url), None);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_files_still_load_and_the_phone_gets_a_reachable_address() {
        let old: RemoteSettings = serde_json::from_str(r#"{"password":"p","port":4100}"#).unwrap();
        assert_eq!((old.port, old.password.as_str(), old.enabled, old.provider.as_str()), (4100, "p", false, "opencode-mobile"));
        let urls = vec!["http://127.0.0.1:4097".to_owned(), "https://x.ts.net:8443".to_owned()];
        assert_eq!(best(&urls).as_deref(), Some("https://x.ts.net:8443"));
        assert_eq!(best(&urls[..1]).as_deref(), Some("http://127.0.0.1:4097"));
        let rows = qr_rows("https://x.ts.net:8443/auth/connect/abc").unwrap();
        assert!(rows.len() >= 21 && rows.iter().all(|r| r.len() == rows.len()));
        assert_eq!(random_route().len(), 16);
    }
}
