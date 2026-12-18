//! Zeron's entities in OpenCode's shapes. The reference is what a real OpenCode 2.6 server answers
//! (`/api/session`, `/api/session/:id/message`, `/api/project`, `/api/location`).
//!
//! - A Zeron chat is an OpenCode session; its id is kept, so every route can name it back.
//! - A Zeron space (a project folder) is an OpenCode project; its id is the space id.
//! - An agent ("harness") is an OpenCode provider, its models the provider's models: `providerID` is the
//!   harness slug (`talos`, `claude-code`, ...), `id` the model id Zeron uses.

use serde_json::{Value, json};
use zeron_doc::MessageRole;
use zeron_proto::{Chat, Model, Space};

use crate::transcript::RenderedMessage;

fn ms(at: chrono::DateTime<chrono::Utc>) -> i64 {
    at.timestamp_millis()
}

fn zero_tokens() -> Value {
    json!({ "input": 0, "output": 0, "reasoning": 0, "cache": { "read": 0, "write": 0 } })
}

/// The folder a chat works in: its own, else its project's, else the home folder.
pub(crate) fn chat_directory(chat: &Chat, spaces: &[Space]) -> String {
    chat.cwd
        .clone()
        .or_else(|| space_of(chat, spaces).map(|s| s.path.clone()))
        .unwrap_or_else(home)
}

pub(crate) fn home() -> String {
    std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_else(|_| "/".into())
}

fn space_of<'a>(chat: &Chat, spaces: &'a [Space]) -> Option<&'a Space> {
    let id = chat.space_id.as_deref()?;
    spaces.iter().find(|s| s.id == id)
}

/// The OpenCode project id of a folder: its Zeron space id, or for a folder without one a stable id
/// from its path (so a client sees the same project twice).
pub(crate) fn project_id(directory: &str, spaces: &[Space]) -> String {
    spaces
        .iter()
        .find(|s| s.path == directory)
        .map(|s| s.id.clone())
        .unwrap_or_else(|| {
            use sha2::Digest;
            let digest = sha2::Sha256::digest(directory.as_bytes());
            digest.iter().take(20).map(|b| format!("{b:02x}")).collect()
        })
}

pub(crate) fn model_ref(chat: &Chat) -> Option<Value> {
    let config = chat.config.as_ref()?;
    let mut model = json!({
        "id": config.model.clone().unwrap_or_else(|| "default".into()),
        "providerID": config.harness.as_str(),
    });
    if let Some(level) = config.reasoning {
        model["variant"] = serde_json::to_value(level).unwrap_or(Value::Null);
    }
    Some(model)
}

pub(crate) fn session(chat: &Chat, spaces: &[Space], busy: bool) -> Value {
    let directory = chat_directory(chat, spaces);
    let created = ms(chat.created_at);
    let updated = chat.last_message_at.map(ms).unwrap_or(created);
    let mut time = json!({ "created": created, "updated": updated });
    if busy {
        time["busy"] = json!(updated);
    } else {
        time["idle"] = json!(updated);
    }
    if let Some(seen) = chat.last_seen_at {
        time["viewed"] = json!(ms(seen));
    }
    if chat.archived {
        time["archived"] = json!(updated);
    }
    let mut out = json!({
        "id": chat.id,
        "projectID": project_id(&directory, spaces),
        "agent": "build",
        "cost": 0,
        "tokens": zero_tokens(),
        "time": time,
        "location": { "directory": directory },
    });
    if let Some(title) = chat.title.as_deref().filter(|t| !t.is_empty()) {
        out["title"] = json!(title);
    }
    if let Some(model) = model_ref(chat) {
        out["model"] = model;
    }
    if let Some(parent) = chat.parent_chat_id.as_deref() {
        out["parentID"] = json!(parent);
    }
    out
}

pub(crate) fn project(space: &Space) -> Value {
    let at = space.git_checked_at.map(ms).unwrap_or_default();
    let mut out = json!({
        "id": space.id,
        "canonical": space.path,
        "time": { "created": at, "updated": at, "active": at },
        "sandboxes": [],
    });
    if let Some(name) = space.name.as_deref() {
        out["name"] = json!(name);
    }
    out
}

pub(crate) fn location(directory: &str, spaces: &[Space]) -> Value {
    let id = project_id(directory, spaces);
    json!({ "directory": directory, "project": { "id": id, "directory": directory, "canonical": directory } })
}

/// A Zeron model as an OpenCode `Model.Info`, under its agent as the provider.
pub(crate) fn model(harness: &str, model: &Model) -> Value {
    let variants: Vec<Value> = model
        .reasoning_levels
        .iter()
        .filter_map(|level| serde_json::to_value(level).ok())
        .map(|id| json!({ "id": id }))
        .collect();
    json!({
        "id": model.id,
        "modelID": model.id,
        "providerID": harness,
        "name": model.label,
        "capabilities": { "tools": true, "input": ["text", "image"], "output": ["text"] },
        "variants": variants,
        "time": { "released": 0 },
        "cost": [],
        "status": "active",
        "enabled": true,
        "limit": { "context": 200000, "output": 32000 },
    })
}

/// One transcript message as OpenCode messages, oldest first: a user message, or an assistant one
/// followed by its turn's `idle` marker once complete.
pub(crate) fn messages(message: &RenderedMessage, model: Option<&Value>) -> Vec<Value> {
    let created = message.created_at;
    match message.role {
        MessageRole::User => vec![json!({
            "id": message.id,
            "time": { "created": created },
            "type": "user",
            "text": message.text,
        })],
        MessageRole::System => vec![json!({
            "id": message.id,
            "time": { "created": created },
            "type": "synthetic",
            "text": message.text,
        })],
        MessageRole::Assistant => {
            let streaming = matches!(message.status, Some(zeron_doc::MessageStatus::Streaming));
            let aborted = matches!(message.status, Some(zeron_doc::MessageStatus::Aborted));
            let mut content = assistant_content(message);
            for error in &message.errors {
                content.push(json!({ "type": "text", "text": format!("**Error:** {error}") }));
            }
            let mut time = json!({ "created": created });
            if !streaming {
                time["completed"] = json!(created);
            }
            let mut assistant = json!({
                "id": message.id,
                "time": time,
                "type": "assistant",
                "agent": "build",
                "content": content,
                "cost": 0,
                "tokens": zero_tokens(),
            });
            if let Some(model) = model {
                assistant["model"] = model.clone();
            }
            if streaming {
                return vec![assistant];
            }
            assistant["finish"] = json!(if aborted { "abort" } else { "stop" });
            let outcome = if aborted { "interrupted" } else if message.errors.is_empty() { "succeeded" } else { "failed" };
            vec![
                assistant,
                json!({
                    "id": format!("{}-idle", message.id),
                    "time": { "created": created },
                    "type": "idle",
                    "outcome": outcome,
                }),
            ]
        }
    }
}

/// An assistant message's content in the order Zeron kept it: reasoning, text and tool calls.
fn assistant_content(message: &RenderedMessage) -> Vec<Value> {
    let mut content = Vec::new();
    for part in &message.parts {
        match part {
            zeron_doc::MessagePart::Reasoning { text, .. } if !text.trim().is_empty() => {
                content.push(json!({ "type": "reasoning", "text": text }));
            }
            zeron_doc::MessagePart::Text { text, .. } if !text.trim().is_empty() => {
                content.push(json!({ "type": "text", "text": text }));
            }
            _ => {
                if let Some(tool) = tool(part, message.created_at) {
                    content.push(tool);
                }
            }
        }
    }
    if content.is_empty() && !message.text.is_empty() {
        content.push(json!({ "type": "text", "text": message.text }));
    }
    content
}

/// A Zeron tool call as OpenCode names it and the input it shows.
pub(crate) fn tool_call(call: &zeron_proto::ToolCall) -> (String, Value) {
    use zeron_proto::ToolCall as T;
    let mut input = serde_json::Map::new();
    let mut put = |k: &str, v: Option<Value>| {
        if let Some(v) = v.filter(|v| !v.is_null()) {
            input.insert(k.to_owned(), v);
        }
    };
    let name = match call {
        T::Exec { command } => {
            put("command", Some(json!(command)));
            "bash".to_owned()
        }
        T::ReadFile { path } => {
            put("filePath", Some(json!(path)));
            "read".to_owned()
        }
        T::WriteFile { path, content } => {
            put("filePath", Some(json!(path)));
            put("content", content.as_ref().map(|c| json!(c)));
            "write".to_owned()
        }
        T::EditFile { path, old_string, new_string } => {
            put("filePath", Some(json!(path)));
            put("oldString", old_string.as_ref().map(|s| json!(s)));
            put("newString", new_string.as_ref().map(|s| json!(s)));
            "edit".to_owned()
        }
        T::ApplyPatch { path } => {
            put("filePath", path.as_ref().map(|p| json!(p)));
            "apply_patch".to_owned()
        }
        T::Search { pattern, path } => {
            put("pattern", Some(json!(pattern)));
            put("path", path.as_ref().map(|p| json!(p)));
            "grep".to_owned()
        }
        T::Glob { pattern } => {
            put("pattern", Some(json!(pattern)));
            "glob".to_owned()
        }
        T::WebFetch { url, prompt } => {
            put("url", Some(json!(url)));
            put("prompt", prompt.as_ref().map(|p| json!(p)));
            "webfetch".to_owned()
        }
        T::WebSearch { query } => {
            put("query", Some(json!(query)));
            "websearch".to_owned()
        }
        T::Todo { items } => {
            put("todos", serde_json::to_value(items).ok());
            "todowrite".to_owned()
        }
        T::Mcp { server, tool, input: args } => {
            if let Some(Value::Object(args)) = args {
                for (k, v) in args {
                    put(k, Some(v.clone()));
                }
            }
            format!("{server}_{tool}")
        }
        T::Unknown { name, input: args } => {
            match args {
                Some(Value::Object(args)) => {
                    for (k, v) in args {
                        put(k, Some(v.clone()));
                    }
                }
                Some(other) => put("input", Some(other.clone())),
                None => {}
            }
            name.clone()
        }
    };
    (name, Value::Object(input))
}

/// A tool part's state the way OpenCode keeps one: running, completed with its output, or failed.
pub(crate) fn tool_state(input: &Value, is_error: bool, resolved: bool, output: Option<&str>) -> Value {
    let text = output.filter(|o| !o.is_empty()).unwrap_or(if is_error { "Failed" } else { "Done" });
    if !resolved {
        json!({ "status": "running", "input": input, "metadata": {} })
    } else if is_error {
        json!({
            "status": "error",
            "input": input,
            "error": { "type": "tool", "message": text },
            "content": [{ "type": "text", "text": text }],
        })
    } else {
        json!({ "status": "completed", "input": input, "content": [{ "type": "text", "text": text }], "metadata": {} })
    }
}

fn tool(part: &zeron_doc::MessagePart, created: i64) -> Option<Value> {
    let zeron_doc::MessagePart::Tool { id, call, is_error, resolved, output, .. } = part else {
        return None;
    };
    let (name, input) = tool_call(call);
    let mut time = json!({ "created": created });
    if *resolved {
        time["completed"] = json!(created);
    }
    Some(json!({
        "type": "tool",
        "id": id,
        "name": name,
        "executed": true,
        "state": tool_state(&input, *is_error, *resolved, output.as_deref()),
        "time": time,
    }))
}

/// A Zeron question set waiting for the user (`PendingInput`) as an OpenCode form: one field per
/// question, keyed by the question's id; the form's id is Zeron's request id.
pub(crate) fn form(session: &str, pending: &zeron_doc::PendingInput) -> Value {
    let fields: Vec<Value> = pending
        .questions
        .iter()
        .map(|q| {
            let options: Vec<Value> = q.options.iter().map(|o| json!({ "value": o, "label": o })).collect();
            let mut field = json!({
                "key": q.id,
                "type": if q.multi_select { "multiselect" } else { "string" },
                "title": if q.question.is_empty() { q.header.clone() } else { q.question.clone() },
                "required": true,
            });
            if !q.header.is_empty() && !q.question.is_empty() && q.header != q.question {
                field["description"] = json!(q.header);
            }
            if !options.is_empty() {
                field["options"] = json!(options);
            }
            if let Some(prefill) = q.prefill.as_deref() {
                field["default"] = json!(prefill);
            }
            field
        })
        .collect();
    let title = pending
        .questions
        .first()
        .map(|q| if q.header.is_empty() { q.question.clone() } else { q.header.clone() })
        .unwrap_or_else(|| "Question".into());
    json!({ "id": pending.request_id, "sessionID": session, "title": title, "fields": fields })
}

/// OpenCode's form answer (`{ key: value }`) as Zeron's answers: each question's chosen labels.
pub(crate) fn answers(answer: &Value) -> Vec<Value> {
    answer
        .as_object()
        .into_iter()
        .flatten()
        .map(|(key, value)| {
            let labels: Vec<String> = match value {
                Value::Array(items) => items.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect(),
                Value::String(s) => vec![s.clone()],
                Value::Null => Vec::new(),
                other => vec![other.to_string()],
            };
            json!({ "question_id": key, "labels": labels })
        })
        .collect()
}
