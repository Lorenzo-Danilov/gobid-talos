use zgx_script::ScriptHost;

use crate::plugins::{grants, json_value, value_json};

pub const PLUGIN: &str = "software-factory";

pub fn install(host: &ScriptHost) {
    install_desk(host);
    let name = format!("plugin.{PLUGIN}.look");
    host.async_action(name.clone(), |asked| {
        let chat = value_json(&asked)["chat"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        async move {
            crate::factory_chat::look(chat)
                .await
                .map(|told| json_value(&told))
        }
    });
    host.expose_action(name, Some(grants::own(PLUGIN)));
}

pub fn install_desk(host: &ScriptHost) {
    let name = format!("plugin.{PLUGIN}.factory");
    host.async_action(name.clone(), |asked| {
        let asked = value_json(&asked);
        async move {
            let (tx, rx) = tokio::sync::oneshot::channel();
            std::thread::spawn(move || tx.send(talos_factory::serve(asked)));
            let answer = rx
                .await
                .map_err(|_| "the factory stopped answering".to_owned())??;
            Ok(json_value(&answer))
        }
    });
    host.expose_action(name, Some(grants::own(PLUGIN)));
}
