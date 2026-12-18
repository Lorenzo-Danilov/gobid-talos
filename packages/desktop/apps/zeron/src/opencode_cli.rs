//! `zeron opencode serve|pair`: Zeron for OpenCode's apps.
//!
//! The server's password and address live in `<data>/opencode-server.json` (mode 0600), so `pair` can
//! ask the running server for a pairing code and a restart keeps already-paired devices signed in.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::json;
use zeron_cli::OpencodeCommand;

struct Saved {
    password: String,
    port: u16,
}

fn saved_file(data_dir: &Path) -> PathBuf {
    data_dir.join("opencode-server.json")
}

fn load(data_dir: &Path) -> Option<Saved> {
    let value: serde_json::Value = serde_json::from_slice(&std::fs::read(saved_file(data_dir)).ok()?).ok()?;
    Some(Saved {
        password: value["password"].as_str().filter(|p| !p.is_empty())?.to_owned(),
        port: value["port"].as_u64().and_then(|p| u16::try_from(p).ok()).unwrap_or(4097),
    })
}

fn store(data_dir: &Path, saved: &Saved) -> anyhow::Result<()> {
    std::fs::create_dir_all(data_dir)?;
    let file = saved_file(data_dir);
    let value = json!({ "password": saved.password, "port": saved.port });
    std::fs::write(&file, serde_json::to_vec_pretty(&value)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

fn is_loopback(url: &str) -> bool {
    let host = url.split("://").nth(1).unwrap_or(url).split(['/', ':']).next().unwrap_or_default();
    matches!(host, "localhost" | "127.0.0.1" | "[" | "") || host.starts_with("127.")
}

/// A terminal QR code, two rows of modules per line, with a light border.
fn qr(text: &str) -> anyhow::Result<String> {
    use qrcode::render::unicode::Dense1x2;
    let code = qrcode::QrCode::new(text.as_bytes())?;
    let image = code
        .render::<Dense1x2>()
        .dark_color(Dense1x2::Light)
        .light_color(Dense1x2::Dark)
        .quiet_zone(true)
        .build();
    Ok(image.lines().map(|line| format!("  {line}")).collect::<Vec<_>>().join("\n"))
}

pub async fn run(command: OpencodeCommand, ipc_port: u16, data_dir: &Path) -> anyhow::Result<()> {
    match command {
        OpencodeCommand::Serve { hostname, port, web_dir, urls } => {
            let password = match load(data_dir) {
                Some(saved) => saved.password,
                None => zeron_mcp::opencode::new_password(),
            };
            store(data_dir, &Saved { password: password.clone(), port })?;
            let addr = format!("{hostname}:{port}").parse()?;
            let zeron = zeron_mcp::Zeron::for_person(ipc_port, Some(data_dir.to_path_buf()));
            let config = zeron_mcp::opencode::OpencodeServerConfig { addr, password, web_dir, public_urls: urls };
            zeron_mcp::opencode::serve(config, Arc::new(zeron)).await
        }
        OpencodeCommand::Pair => {
            let saved = load(data_dir)
                .ok_or_else(|| anyhow::anyhow!("No Zeron OpenCode server here yet: start one with `zeron opencode serve`."))?;
            let base = format!("http://127.0.0.1:{}", saved.port);
            let client = reqwest::Client::new();
            let info: serde_json::Value = client
                .get(format!("{base}/api/info"))
                .basic_auth("opencode", Some(&saved.password))
                .send()
                .await
                .map_err(|e| anyhow::anyhow!("The Zeron OpenCode server isn't running on {base} ({e})."))?
                .error_for_status()?
                .json()
                .await?;
            let pair: serde_json::Value = client
                .post(format!("{base}/api/pair"))
                .basic_auth("opencode", Some(&saved.password))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            let code = pair["code"].as_str().unwrap_or_default();
            let minutes = pair["expires_in"].as_u64().unwrap_or(300) / 60;
            let urls: Vec<&str> = info["urls"].as_array().into_iter().flatten().filter_map(|u| u.as_str()).collect();
            println!("\n  Open a link to connect. Links work once and expire in {minutes} minutes.\n");
            for url in &urls {
                println!("  {}/auth/connect/{code}", url.trim_end_matches('/'));
            }
            // Like `opencode pair`: the QR code carries only addresses the scanning device can reach.
            let remote: Vec<&str> = urls.iter().copied().filter(|u| !is_loopback(u)).collect();
            if remote.is_empty() {
                println!("\n  To connect from your phone, start the server with `--hostname 0.0.0.0` (Tailscale recommended).");
            } else {
                // The first reachable link itself, so a phone's camera opens it straight in the browser.
                let link = format!("{}/auth/connect/{code}", remote[0].trim_end_matches('/'));
                println!("\n  Scan to open {link}\n\n{}", qr(&link)?);
            }
            Ok(())
        }
    }
}
