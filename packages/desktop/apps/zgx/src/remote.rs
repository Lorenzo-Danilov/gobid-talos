//! Remote access for OpenCode's apps (`/remote`, Settings → Devices → Remote): the engine runs the server;
//! these actions read its status, change its settings and ask for a pairing link with its QR code.

use serde_json::json;
use zgx_script::ScriptHost;

use crate::engine;
use crate::plugins::{json_value, value_json};

pub fn install(host: &ScriptHost) {
    host.async_action("remote.status", |_| async move {
        let reply = engine::get().call("GetRemoteAccess", json!({})).await?;
        Ok(json_value(&reply))
    });
    host.async_action("remote.set", |args| {
        let patch = value_json(&args);
        async move {
            let reply = engine::get().call("SetRemoteAccess", patch).await?;
            Ok(json_value(&reply))
        }
    });
    host.async_action("remote.pair", |_| async move {
        let reply = engine::get().call("PairRemoteAccess", json!({})).await?;
        Ok(json_value(&reply))
    });
}
