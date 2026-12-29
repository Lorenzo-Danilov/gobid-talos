use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};

use talos_sdk::{Ask, Options, Permission, RewindScope, Server, Talos, Value, json};

const WHY: &str = "needs bun and the sources of Talos beside the app";

fn answer(stream: TcpStream) {
    let mut reader = BufReader::new(stream);
    let (mut line, mut length) = (String::new(), 0);
    reader.read_line(&mut line).unwrap();
    loop {
        let mut header = String::new();
        reader.read_line(&mut header).unwrap();
        let Some((name, value)) = header.trim().split_once(':') else {
            break;
        };
        if name.eq_ignore_ascii_case("content-length") {
            length = value.trim().parse().unwrap();
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).unwrap();
    let asked = String::from_utf8_lossy(&body);
    let (kind, told) = if line.starts_with("GET") {
        (
            "application/json",
            json!({ "data": [{ "id": "prova" }] }).to_string(),
        )
    } else {
        let request: Value = serde_json::from_slice(&body).unwrap_or_default();
        let done = request["messages"]
            .as_array()
            .is_some_and(|all| all.iter().any(|message| message["role"] == "tool"));
        let writes = asked.contains("write the file") && !done;
        let delta = if writes {
            let arguments = json!({ "path": "written.txt", "content": "hello" }).to_string();
            json!({ "tool_calls": [{ "index": 0, "id": "w1", "type": "function", "function": { "name": "write_file", "arguments": arguments } }] })
        } else if asked.contains("FORMATO_RISPOSTA") {
            json!({ "content": json!({ "price": 1200 }).to_string() })
        } else {
            json!({ "content": "all ready" })
        };
        let finish = if writes { "tool_calls" } else { "stop" };
        let chunk = json!({ "choices": [{ "index": 0, "delta": delta, "finish_reason": finish }], "usage": { "prompt_tokens": 20, "completion_tokens": 4 } });
        (
            "text/event-stream",
            format!("data: {chunk}\n\ndata: [DONE]\n\n"),
        )
    };
    let head = format!(
        "HTTP/1.1 200 OK\r\ncontent-type: {kind}\r\nconnection: close\r\ncontent-length: {}\r\n\r\n",
        told.len()
    );
    let _ = reader.into_inner().write_all((head + &told).as_bytes());
}

fn model() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || answer(stream));
        }
    });
    address
}

fn options(home: &Path) -> Options {
    let source = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../src/index.ts");
    assert!(source.exists(), "{WHY}");
    let inside = |name: &str| Some(home.join(name).to_string_lossy().into_owned());
    let set = |name: &str, value: Option<String>| (name.to_owned(), value);
    Options {
        command: vec!["bun".into(), source.to_string_lossy().into_owned()],
        cwd: Some(home.into()),
        model: Some("lmstudio/prova".into()),
        env: [
            set("HOME", inside("")),
            set("USERPROFILE", inside("")),
            set("TALOS_CONFIG_DIR", inside("config")),
            set("TALOS_MANAGED_PERMISSIONS", inside("managed.json")),
            set("TALOS_HOME", None),
            set("TALOS_SESSION_DIR", None),
            set("TALOS_MEMORY_DIR", None),
            set("TALOS_COWORK_DIR", None),
            set("LMSTUDIO_HOST", Some(model())),
            set("TALOS_MODELS_DEV", Some("0".into())),
            set("TALOS_DEFAULT_TRUST", Some("deny".into())),
            set("TALOS_COMPLETENESS", Some("0".into())),
            set("TALOS_AUTO_TITLE", Some("0".into())),
        ]
        .into(),
        ..Options::default()
    }
}

#[test]
#[ignore = "needs bun and the sources of Talos beside the app"]
fn the_real_talos_answers_and_keeps_its_chats() {
    let home = tempfile::tempdir().unwrap();
    let talos = Talos::start(options(home.path())).unwrap();
    let answer = talos.ask("hello").unwrap();
    assert_eq!(answer.text, "all ready");
    assert!(answer.usage.unwrap().input_tokens > 0);
    let schema = json!({ "type": "object", "properties": { "price": { "type": "number" } }, "required": ["price"] });
    let ask = Ask {
        schema: Some(schema),
        ..Ask::default()
    };
    assert_eq!(
        talos.ask_with("the price", ask).unwrap().value,
        Some(json!({ "price": 1200 }))
    );
    assert!(talos.model().unwrap().model.ends_with("prova"));
    assert_eq!(
        talos
            .set_model(Some("nobody/none"), None)
            .unwrap_err()
            .code(),
        Some("RPC_BAD_MODEL")
    );
    assert!(!talos.commands().unwrap().is_empty());
    talos.rename("From the desktop").unwrap();
    let chat = talos.chat_id().unwrap();
    assert!(talos.chats(false).unwrap().iter().any(|one| one.id == chat));
    talos.archive(None, true).unwrap();
    assert!(talos.chats(false).unwrap().iter().all(|one| one.id != chat));
}

#[test]
#[ignore = "needs bun and the sources of Talos beside the app"]
fn the_real_talos_writes_only_with_a_yes_and_goes_back() {
    let home = tempfile::tempdir().unwrap();
    let written = home.path().join("written.txt");
    Talos::start(options(home.path()))
        .unwrap()
        .ask("write the file")
        .unwrap();
    assert!(!written.exists());
    let mut allowed = options(home.path());
    allowed.on_permission = Some(Box::new(|_, _| Permission::Allow));
    let talos = Talos::start(allowed).unwrap();
    talos.ask("write the file").unwrap();
    assert_eq!(std::fs::read_to_string(&written).unwrap(), "hello");
    let points = talos.rewind_points().unwrap();
    assert_eq!(
        talos.rewind(&points[0].id, RewindScope::Both).unwrap(),
        ["written.txt"]
    );
    assert!(!written.exists());
}

#[test]
#[ignore = "needs bun and the sources of Talos beside the app"]
fn the_real_talos_is_managed() {
    let home = tempfile::tempdir().unwrap();
    let server = Server::start(&options(home.path())).unwrap();
    let talos = server.enterprise();
    let names = talos.operations().unwrap();
    assert!(names.iter().any(|one| one["name"] == "company.set"));
    let rules = talos.call("company.read", json!({})).unwrap();
    let change =
        json!({ "revision": rules["revision"], "set": { "deniedModels": ["forbidden/*"] } });
    talos.call("company.set", change.clone()).unwrap();
    let after = talos.call("company.read", json!({})).unwrap();
    assert_eq!(after["rules"], json!({ "deniedModels": ["forbidden/*"] }));
    assert_eq!(
        talos.call("company.set", change).unwrap_err().code(),
        Some("conflict")
    );
    assert!(talos.call("skills.list", json!({})).is_ok());
}
