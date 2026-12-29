use std::io::Write;

use serde_json::{Value, json};

fn say(id: &Value, event: Value) {
    let mut out = std::io::stdout().lock();
    writeln!(out, "{}", json!({ "id": id, "event": event })).unwrap();
    out.flush().unwrap();
}

fn note(line: &str) {
    if let Ok(path) = std::env::var("FIXTURE_LOG") {
        let mut log = std::fs::File::options()
            .create(true)
            .append(true)
            .open(path)
            .unwrap();
        writeln!(log, "{line}").unwrap();
    }
}

fn asks(text: &str) -> Option<Value> {
    Some(match text {
        "permission" => {
            json!({ "type": "permission_request", "requestId": "1", "action": "write_file", "detail": "a.txt" })
        }
        "tool" => {
            json!({ "type": "tool_guard_request", "requestId": "1", "toolName": "bash", "input": { "command": "ls" } })
        }
        "function" => {
            json!({ "type": "program_tool_request", "requestId": "1", "name": "price", "input": { "of": "tractor" } })
        }
        "question" => {
            json!({ "type": "ui_request", "requestId": "1", "kind": "select", "title": "Which?", "items": ["one", "two"] })
        }
        _ => return None,
    })
}

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let mode = arguments[0].clone();
    let private = std::env::var_os("TALOS_BACKEND_MANAGE_TOKEN").is_some();
    note(&json!({ "arguments": arguments[1..], "private": private }).to_string());
    if arguments.iter().any(|argument| argument == "enterprise") {
        println!("not an address");
        std::io::stdin().lines().for_each(drop);
        return;
    }
    println!("a line that is not for the program");
    let mut open = Value::Null;
    for line in std::io::stdin().lines() {
        let line = line.unwrap();
        note(&line);
        let request: Value = serde_json::from_str(&line).unwrap();
        let id = &request["id"];
        match request["type"].as_str().unwrap() {
            "capabilities" => {
                let mut known = vec!["prompt", "integration"];
                if mode != "old" {
                    known.push("tool_guard");
                }
                let protocol = json!({ "name": "gobidgroup.talos-rpc", "requests": known });
                say(id, json!({ "type": "capabilities", "protocol": protocol }));
                say(id, json!({ "type": "done" }));
                if mode == "loose" {
                    say(
                        &Value::Null,
                        json!({ "type": "ui_notify", "message": "hello" }),
                    );
                }
            }
            "prompt" if mode == "broken" => println!("{{broken"),
            "prompt" if mode == "gone" => {
                eprintln!("the key is missing");
                std::process::exit(3);
            }
            "prompt" => {
                let text = request["text"].as_str().unwrap();
                if text == "wait" || asks(text).is_some() {
                    open = id.clone();
                    if let Some(event) = asks(text) {
                        say(id, event);
                    }
                    continue;
                }
                say(id, json!({ "type": "text", "delta": "I look first." }));
                say(id, json!({ "type": "tool_result" }));
                say(id, json!({ "type": "text", "delta": " All " }));
                say(id, json!({ "type": "text", "delta": "good. " }));
                if request["schema"].is_object() && text != "no schema" {
                    say(
                        id,
                        json!({ "type": "structured_output", "value": { "price": 12 } }),
                    );
                }
                let session = json!({ "requests": 1, "inputTokens": 20, "outputTokens": 4, "cacheReadTokens": 0, "costUsd": 0.5 });
                say(id, json!({ "type": "usage_report", "session": session }));
                say(id, json!({ "type": "done" }));
            }
            "abort" if open.is_null() => {
                say(
                    id,
                    json!({ "type": "error", "message": "nothing to stop", "code": "RPC_NOT_RUNNING" }),
                );
            }
            "abort" => {
                say(
                    &open,
                    json!({ "type": "error", "message": "stopped", "code": "RPC_ABORTED" }),
                );
                say(id, json!({ "type": "aborted", "target": open }));
                open = Value::Null;
            }
            "permission" | "tool_guard_answer" | "program_tool_answer" | "ui_response" => {
                let mut answer = request.clone();
                answer.as_object_mut().unwrap().remove("id");
                say(
                    &open,
                    json!({ "type": "text", "delta": answer.to_string() }),
                );
                say(&open, json!({ "type": "done" }));
                say(id, json!({ "type": "done" }));
                open = Value::Null;
            }
            "history" => {
                say(id, json!({ "type": "history", "sessionId": "chat-1" }));
                say(id, json!({ "type": "done" }));
            }
            "integration" => {
                say(
                    id,
                    json!({ "type": "integration", "run": { "id": "run-1" }, "step": { "id": "step-1" }, "integration": { "id": "a" } }),
                );
                say(id, json!({ "type": "done" }));
            }
            _ => say(id, json!({ "type": "done" })),
        }
    }
}
