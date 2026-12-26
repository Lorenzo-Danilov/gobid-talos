//! Talos terminals open on this machine, seen from Zeron: every Talos TUI registers itself in
//! `~/.talos/live/<id>.json` with a Unix socket and a token (Talos's `src/live`). These actions list them
//! with their tabs, read a tab's latest messages, send a message to a tab and stop a running turn: the
//! "Talos attivi" window polls them to show the terminals' chats live.

use std::path::PathBuf;
use std::time::Duration;

use serde_json::{Value as Json, json};
use zgx_script::ScriptHost;

use crate::plugins::{json_value, value_json};

const TIMEOUT: Duration = Duration::from_secs(4);
const MAX_MESSAGES: u64 = 200;

pub fn install(host: &ScriptHost) {
    host.async_action("talos_live.list", |_| async move {
        let reply = blocking(list).await?;
        Ok(json_value(&reply))
    });
    host.async_action("talos_live.read", |args| {
        let args = value_json(&args);
        async move {
            let instance = text(&args, "instance")?;
            let limit = args.get("limit").and_then(Json::as_u64).unwrap_or(60).clamp(1, MAX_MESSAGES);
            let tab = args.get("tab").and_then(Json::as_str).unwrap_or_default().to_owned();
            let reply = blocking(move || call(&instance, "read", json!({ "tab": tab, "limit": limit }))).await?;
            Ok(json_value(&reply))
        }
    });
    host.async_action("talos_live.send", |args| {
        let args = value_json(&args);
        async move {
            let instance = text(&args, "instance")?;
            let message = text(&args, "text")?;
            let tab = args.get("tab").and_then(Json::as_str).unwrap_or_default().to_owned();
            // `wait: false`: the reply streams into the tab, the window follows it by polling.
            let params = json!({ "tab": tab, "text": message, "wait": false, "origin": "zeron" });
            let reply = blocking(move || call(&instance, "send", params)).await?;
            Ok(json_value(&reply))
        }
    });
    // The terminal's project workflows and the tab's runs, each with its steps as the terminal shows them.
    host.async_action("talos_live.workflows", |args| {
        let args = value_json(&args);
        async move {
            let instance = text(&args, "instance")?;
            let tab = args.get("tab").and_then(Json::as_str).unwrap_or_default().to_owned();
            let reply = blocking(move || call(&instance, "workflows", json!({ "tab": tab }))).await?;
            Ok(json_value(&reply))
        }
    });
    // `/workflow:<nome> input=valore…` started in the terminal's tab without a model turn.
    host.async_action("talos_live.workflow_run", |args| {
        let args = value_json(&args);
        async move {
            let instance = text(&args, "instance")?;
            let line = text(&args, "text")?;
            let tab = args.get("tab").and_then(Json::as_str).unwrap_or_default().to_owned();
            let reply = blocking(move || call(&instance, "workflow_run", json!({ "tab": tab, "text": line }))).await?;
            Ok(json_value(&reply))
        }
    });
    host.async_action("talos_live.schedules", |args| {
        let args = value_json(&args);
        async move {
            let instance = text(&args, "instance")?;
            let tab = args.get("tab").and_then(Json::as_str).unwrap_or_default().to_owned();
            let reply = blocking(move || known(call(&instance, "schedules", json!({ "tab": tab })))).await?;
            Ok(json_value(&reply))
        }
    });
    host.async_action("talos_live.schedule_request", |args| {
        let args = value_json(&args);
        async move {
            let instance = text(&args, "instance")?;
            let params = schedule_params(&args);
            let reply = blocking(move || known(call(&instance, "schedule_request", params))).await?;
            Ok(json_value(&reply))
        }
    });
    host.async_action("talos_live.stop", |args| {
        let args = value_json(&args);
        async move {
            let instance = text(&args, "instance")?;
            let tab = args.get("tab").and_then(Json::as_str).unwrap_or_default().to_owned();
            let reply = blocking(move || call(&instance, "stop", json!({ "tab": tab }))).await?;
            Ok(json_value(&reply))
        }
    });
}

const SCHEDULE_FIELDS: [&str; 9] = ["tab", "action", "id", "prompt", "workflow", "inputs", "every_seconds", "cron", "at"];

fn schedule_params(args: &Json) -> Json {
    let given = SCHEDULE_FIELDS.iter().filter_map(|key| args.get(*key).filter(|v| !v.is_null()).map(|v| ((*key).to_owned(), v.clone())));
    Json::Object(given.collect())
}

fn known(reply: Result<Json, String>) -> Result<Json, String> {
    match reply {
        Err(error) if error.contains("unknown method") || error.contains("not supported by this terminal") => Ok(json!({ "unsupported": true })),
        other => other,
    }
}

fn text(args: &Json, key: &str) -> Result<String, String> {
    args.get(key)
        .and_then(Json::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("{key} missing"))
}

/// Socket work off the UI thread; the oneshot works on any executor.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || {
        let _ = tx.send(work());
    });
    rx.await.map_err(|_| "Talos live: worker stopped".to_owned())?
}

fn live_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("TALOS_LIVE_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    if let Some(dir) = std::env::var_os("TALOS_CONFIG_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir).join("live"));
    }
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(|home| PathBuf::from(home).join(".talos").join("live"))
}

#[derive(Clone, Debug)]
struct Instance {
    id: String,
    pid: i64,
    socket: String,
    token: String,
    cwd: String,
    started_at: f64,
    version: String,
}

fn alive(pid: i64) -> bool {
    #[cfg(unix)]
    {
        // SAFETY: signal 0 only checks that the process exists.
        pid > 0 && (unsafe { libc::kill(pid as libc::pid_t, 0) } == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
    }
    #[cfg(not(unix))]
    {
        pid > 0
    }
}

fn instances() -> Vec<Instance> {
    let Some(dir) = live_dir() else { return Vec::new() };
    let Ok(entries) = std::fs::read_dir(&dir) else { return Vec::new() };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(&path) else { continue };
        let Ok(v) = serde_json::from_str::<Json>(&raw) else { continue };
        let field = |k: &str| v.get(k).and_then(Json::as_str).unwrap_or_default().to_owned();
        let instance = Instance {
            id: field("id"),
            pid: v.get("pid").and_then(Json::as_i64).unwrap_or(0),
            socket: field("socket"),
            token: field("token"),
            cwd: field("cwd"),
            started_at: v.get("startedAt").and_then(Json::as_f64).unwrap_or(0.0),
            version: field("version"),
        };
        if instance.id.is_empty() || instance.socket.is_empty() || !alive(instance.pid) {
            continue;
        }
        out.push(instance);
    }
    out.sort_by(|a, b| b.started_at.total_cmp(&a.started_at));
    out
}

fn find(id: &str) -> Result<Instance, String> {
    instances().into_iter().find(|i| i.id == id).ok_or_else(|| "This Talos terminal is closed".to_owned())
}

#[cfg(unix)]
fn session(instance: &Instance, method: &str, params: Json) -> Result<Json, String> {
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::net::UnixStream;

    let stream = UnixStream::connect(&instance.socket).map_err(|e| format!("Talos live: {e}"))?;
    stream.set_read_timeout(Some(TIMEOUT)).ok();
    stream.set_write_timeout(Some(TIMEOUT)).ok();
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut ask = |id: u32, method: &str, params: Json| -> Result<Json, String> {
        let line = json!({ "id": id, "method": method, "params": params }).to_string() + "\n";
        writer.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        loop {
            let mut reply = String::new();
            if reader.read_line(&mut reply).map_err(|e| e.to_string())? == 0 {
                return Err("Talos live: connection closed".to_owned());
            }
            let Ok(v) = serde_json::from_str::<Json>(&reply) else { continue };
            if v.get("id").and_then(Json::as_u64) != Some(u64::from(id)) {
                continue; // a pushed event (turn_end), not our answer
            }
            if let Some(error) = v.get("error").and_then(Json::as_str) {
                return Err(error.to_owned());
            }
            return Ok(v.get("result").cloned().unwrap_or(Json::Null));
        }
    };
    ask(1, "hello", json!({ "token": instance.token }))?;
    ask(2, method, params)
}

#[cfg(not(unix))]
fn session(_instance: &Instance, _method: &str, _params: Json) -> Result<Json, String> {
    Err("Talos terminals are reachable only from Linux and macOS for now".to_owned())
}

fn call(id: &str, method: &str, params: Json) -> Result<Json, String> {
    let instance = find(id)?;
    session(&instance, method, params)
}

/// Every open terminal with its state (folder, model, tabs with running and activity); a terminal that
/// doesn't answer still shows, with its error.
fn list() -> Result<Json, String> {
    let rows: Vec<Json> = instances()
        .into_iter()
        .map(|i| {
            let state = session(&i, "state", json!({}));
            let folder = std::path::Path::new(&i.cwd).file_name().and_then(|n| n.to_str()).unwrap_or(&i.cwd).to_owned();
            json!({
                "id": i.id,
                "pid": i.pid,
                "cwd": i.cwd,
                "folder": folder,
                "startedAt": i.started_at,
                "version": i.version,
                "state": state.as_ref().ok(),
                "error": state.err(),
            })
        })
        .collect();
    Ok(Json::Array(rows))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_live_terminal_through_its_socket() {
        use std::io::{BufRead, BufReader, Write};
        use std::os::unix::net::UnixListener;

        let dir = std::env::temp_dir().join(format!("zeron-talos-live-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let socket = dir.join("t.sock");
        let _ = std::fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket).unwrap();
        std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut out = stream.try_clone().unwrap();
            for line in BufReader::new(stream).lines() {
                let v: Json = serde_json::from_str(&line.unwrap()).unwrap();
                let id = v["id"].clone();
                let reply = match v["method"].as_str().unwrap() {
                    "hello" if v["params"]["token"] == "tok" => json!({ "id": id, "result": { "ok": true } }),
                    "hello" => json!({ "id": id, "error": "unauthorized" }),
                    _ => {
                        // an event pushed before the answer must be skipped
                        writeln!(out, "{}", json!({ "event": "turn_end", "tab": "main" })).unwrap();
                        json!({ "id": id, "result": { "tab": "main", "messages": [{ "role": "user", "text": "ciao" }] } })
                    }
                };
                writeln!(out, "{reply}").unwrap();
            }
        });
        let instance = Instance {
            id: "x".into(),
            pid: std::process::id() as i64,
            socket: socket.to_string_lossy().into_owned(),
            token: "tok".into(),
            cwd: "/tmp".into(),
            started_at: 0.0,
            version: String::new(),
        };
        let read = session(&instance, "read", json!({ "tab": "main" })).unwrap();
        assert_eq!(read["messages"][0]["text"], "ciao");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_older_talos_says_it_has_no_schedules_instead_of_failing() {
        assert_eq!(known(Err("unknown method: schedules".into())).unwrap()["unsupported"], true);
        assert_eq!(known(Err("schedules not supported by this terminal".into())).unwrap()["unsupported"], true);
        assert_eq!(known(Err("schedule request pending".into())).unwrap_err(), "schedule request pending");
        assert_eq!(known(Ok(json!({ "schedules": [] }))).unwrap(), json!({ "schedules": [] }));
    }

    #[test]
    fn a_schedule_request_carries_only_its_own_fields() {
        let args = json!({ "instance": "x", "tab": "main", "action": "create", "prompt": "p", "every_seconds": 60, "cron": null, "expires_at": "2099" });
        assert_eq!(schedule_params(&args), json!({ "tab": "main", "action": "create", "prompt": "p", "every_seconds": 60 }));
    }

    #[test]
    fn dead_processes_are_not_alive() {
        assert!(alive(std::process::id() as i64));
        assert!(!alive(0));
    }
}
