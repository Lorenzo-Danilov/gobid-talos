use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::thread::JoinHandle;

use talos_sdk::{Enterprise, Value, json};

const TOKEN: &str = "a-key-nobody-else-has";

struct Asked {
    line: String,
    key: String,
    body: Value,
}

fn serve(answers: Vec<(&'static str, String)>) -> (String, JoinHandle<Vec<Asked>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let served = std::thread::spawn(move || {
        let mut asked = Vec::new();
        for (head, body) in answers {
            let (stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream);
            let (mut line, mut key, mut length) = (String::new(), String::new(), 0);
            reader.read_line(&mut line).unwrap();
            loop {
                let mut header = String::new();
                reader.read_line(&mut header).unwrap();
                let Some((name, value)) = header.trim().split_once(": ") else {
                    break;
                };
                match name.to_ascii_lowercase().as_str() {
                    "authorization" => key = value.into(),
                    "content-length" => length = value.parse().unwrap(),
                    _ => {}
                }
            }
            let mut sent = vec![0; length];
            reader.read_exact(&mut sent).unwrap();
            let body_sent = serde_json::from_slice(&sent).unwrap_or_default();
            asked.push(Asked {
                line,
                key,
                body: body_sent,
            });
            let answer = format!(
                "HTTP/1.1 {head}\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}",
                body.len()
            );
            reader.into_inner().write_all(answer.as_bytes()).unwrap();
        }
        asked
    });
    (address, served)
}

#[test]
fn an_operation_goes_with_its_fields_and_the_key() {
    let (address, served) = serve(vec![
        (
            "200 OK",
            json!({ "result": { "revision": "1" } }).to_string(),
        ),
        (
            "409 Conflict",
            json!({ "error": "changed meanwhile", "code": "conflict" }).to_string(),
        ),
        ("502 Bad Gateway", "oops".into()),
    ]);
    let talos = Enterprise::new(&address, TOKEN).unwrap();
    let read = talos.call("company.read", json!({ "deep": true })).unwrap();
    assert_eq!(read, json!({ "revision": "1" }));
    let error = talos.call("company.set", json!({})).unwrap_err();
    assert_eq!(
        (error.code(), error.to_string().as_str()),
        (Some("conflict"), "changed meanwhile")
    );
    assert_eq!(talos.operations().unwrap_err().to_string(), "errore 502");
    let asked = served.join().unwrap();
    assert!(asked[0].line.starts_with("POST /api/admin/operations "));
    assert_eq!(asked[0].key, format!("Bearer {TOKEN}"));
    assert_eq!(
        asked[0].body,
        json!({ "deep": true, "operation": "company.read" })
    );
}

#[test]
fn the_key_never_follows_a_redirect_or_shows() {
    let (elsewhere, _unused) = serve(vec![]);
    let head: &'static str = format!("302 Found\r\nlocation: {elsewhere}/steal").leak();
    let (address, served) = serve(vec![(head, String::new())]);
    let talos = Enterprise::new(&address, TOKEN).unwrap();
    assert_eq!(talos.operations().unwrap_err().to_string(), "errore 302");
    assert_eq!(served.join().unwrap().len(), 1);
    assert!(!format!("{talos:?}").contains(TOKEN));
}

#[test]
fn only_this_computer_may_do_without_https() {
    for address in [
        "http://talos.example.com",
        "http://127.0.0.1.example.com",
        "http://localhost@example.com",
        "ftp://localhost",
    ] {
        let error = Enterprise::new(address, TOKEN).unwrap_err();
        assert_eq!(error.code(), Some("INSECURE"), "{address}");
    }
    for address in [
        "https://talos.example.com",
        "http://localhost:8787/",
        "http://[::1]:8787",
    ] {
        assert!(Enterprise::new(address, TOKEN).is_ok(), "{address}");
    }
    assert_eq!(
        Enterprise::new("nothing", TOKEN).unwrap_err().code(),
        Some("ADDRESS")
    );
    assert_eq!(
        Enterprise::new("http://localhost", "").unwrap_err().code(),
        Some("TOKEN")
    );
    let nobody = Enterprise::new("http://127.0.0.1:9", TOKEN).unwrap();
    assert_eq!(nobody.operations().unwrap_err().code(), Some("OFFLINE"));
}

#[test]
fn the_map_of_memories_comes_whole() {
    let page = |id: &str, next: Value| {
        let page = json!({ "nodes": [{ "id": id }], "edges": [], "groups": [{ "id": 1, "label": "Work" }], "next": next });
        ("200 OK", json!({ "result": page }).to_string())
    };
    let (address, served) = serve(vec![page("a", json!(1000)), page("b", Value::Null)]);
    let graph = Enterprise::new(&address, TOKEN)
        .unwrap()
        .graph("atlas", None)
        .unwrap();
    assert_eq!(graph.nodes, [json!({ "id": "a" }), json!({ "id": "b" })]);
    assert_eq!(graph.groups.len(), 1);
    assert_eq!(served.join().unwrap()[1].body["offset"], 1000);
}

#[test]
fn memories_are_followed_from_where_they_were_left() {
    let (address, served) = serve(vec![
        (
            "200 OK",
            ": ready\n\nid: 1\ndata: {\"id\":\"1\"}\n\n".into(),
        ),
        (
            "200 OK",
            "id: 2\ndata: {\"id\":\"2\"}\n\nevent: problem\ndata: {\"error\":\"gone\"}\n\n".into(),
        ),
    ]);
    let talos = Enterprise::new(&address, TOKEN).unwrap();
    let mut events = talos.follow("atlas", "chat 1", None);
    assert_eq!(events.next().unwrap().unwrap()["id"], "1");
    assert_eq!(events.next().unwrap().unwrap()["id"], "2");
    assert_eq!(events.next().unwrap().unwrap_err().code(), Some("STREAM"));
    assert!(events.next().is_none());
    let asked = served.join().unwrap();
    assert!(asked[0].line.contains("chat=chat+1") || asked[0].line.contains("chat=chat%201"));
    assert!(asked[1].line.contains("after=1"), "{}", asked[1].line);
}
