//! OpenCode's event stream (`GET /api/event`, server-sent events) over Zeron.
//!
//! Every event goes out to every connected client as `data: {id, created, type, location?, data}`.
//! A prompt's turn is told the way a real OpenCode 2.6 server tells it: `session.execution.started`,
//! `session.step.started`, `session.text.started` / `.delta` / `.ended` (and the same for reasoning),
//! `session.step.ended`, `session.execution.succeeded|failed|interrupted`. Zeron's transcript is followed
//! and each change of a reply becomes the deltas between what was seen and what is there now.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use bytes::Bytes;
use futures::StreamExt;
use http_body_util::{BodyExt, StreamBody};
use hyper::Response;
use hyper::body::Frame;
use serde_json::{Value, json};
use tokio::sync::broadcast;
use zeron_doc::{MessageRole, MessageStatus, TranscriptWindow};

use super::Body;
use crate::transcript::{RenderOptions, render_entries};
use crate::zeron::Zeron;

/// A turn followed longer than this is let go (its messages are still listed).
const FOLLOW_LIMIT: Duration = Duration::from_secs(60 * 60);
const HEARTBEAT: Duration = Duration::from_secs(10);

pub(crate) struct Hub {
    tx: broadcast::Sender<Value>,
    seq: AtomicU64,
    /// Zeron's id of a prompt's message -> the id the OpenCode client gave the prompt.
    aliases: std::sync::Mutex<HashMap<String, String>>,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Hub {
    pub(crate) fn new() -> Self {
        Self { tx: broadcast::channel(1024).0, seq: AtomicU64::new(0), aliases: Default::default() }
    }

    pub(crate) fn alias(&self, zeron: &str, client: &str) {
        if zeron != client {
            self.aliases.lock().unwrap_or_else(|e| e.into_inner()).insert(zeron.to_owned(), client.to_owned());
        }
    }

    /// The id the client knows a message by.
    pub(crate) fn name(&self, zeron: &str) -> String {
        self.aliases.lock().unwrap_or_else(|e| e.into_inner()).get(zeron).cloned().unwrap_or_else(|| zeron.to_owned())
    }

    pub(crate) fn id(&self, prefix: &str) -> String {
        format!("{prefix}_{:x}{:06}", now_ms(), self.seq.fetch_add(1, Ordering::Relaxed) % 1_000_000)
    }

    /// Sends `type` with `data` to every client; `directory` is the session's folder, when known.
    pub(crate) fn emit(&self, kind: &str, directory: Option<&str>, data: Value) {
        let mut event = json!({ "id": self.id("evt"), "created": now_ms(), "type": kind, "data": data });
        if let Some(directory) = directory {
            event["location"] = json!({ "directory": directory });
        }
        let _ = self.tx.send(event);
    }

    /// The SSE response for one client: `server.connected`, then every event, with heartbeats.
    pub(crate) fn stream(&self) -> Response<Body> {
        let first = json!({ "id": self.id("evt"), "type": "server.connected", "data": { "stream": uuid::Uuid::new_v4().to_string() } });
        let rx = self.tx.subscribe();
        let events = futures::stream::unfold((rx, Some(first)), |(mut rx, first)| async move {
            if let Some(first) = first {
                return Some((format!("data: {first}\n\n"), (rx, None)));
            }
            loop {
                match tokio::time::timeout(HEARTBEAT, rx.recv()).await {
                    Ok(Ok(event)) => return Some((format!("data: {event}\n\n"), (rx, None))),
                    // A slow client misses what it couldn't keep up with, like OpenCode's own stream.
                    Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
                    Ok(Err(broadcast::error::RecvError::Closed)) => return None,
                    Err(_) => return Some((": heartbeat\n\n".to_owned(), (rx, None))),
                }
            }
        });
        let frames = events.map(|text| Ok::<_, std::io::Error>(Frame::data(Bytes::from(text))));
        Response::builder()
            .header(hyper::header::CONTENT_TYPE, "text/event-stream")
            .header(hyper::header::CACHE_CONTROL, "no-cache")
            .header("x-accel-buffering", "no")
            .body(BodyExt::boxed_unsync(StreamBody::new(frames)))
            .unwrap()
    }
}

#[derive(Default, Clone)]
struct Seen {
    text: String,
    reasoning: String,
    done: bool,
    /// Each tool call announced, and whether its end was told.
    tools: HashMap<String, bool>,
}

/// Follows chat `session`'s transcript after a prompt and tells its turn as OpenCode events, until the
/// reply is complete (or aborted, or an hour passes).
pub(crate) fn follow_turn(hub: Arc<Hub>, zeron: Arc<Zeron>, session: String, directory: String, model: Option<Value>) {
    tokio::spawn(async move {
        let dir = Some(directory.as_str());
        let window = TranscriptWindow { limit: 20, offset: 0, after: None };
        let mut follow = match zeron.follow_transcript(&session, None, window).await {
            Ok(follow) => follow,
            Err(error) => {
                tracing::warn!(%error, %session, "opencode events: can't follow the chat");
                return;
            }
        };
        hub.emit("session.execution.started", None, json!({ "sessionID": session }));
        // What was already there before the prompt isn't this turn's.
        let mut seen: HashMap<String, Seen> = HashMap::new();
        let mut primed = false;
        // The question set last announced, so each is announced once.
        let mut asked: Option<String> = None;
        let deadline = tokio::time::Instant::now() + FOLLOW_LIMIT;
        loop {
            match tokio::time::timeout_at(deadline, follow.next()).await {
                Ok(Ok(())) => {}
                Ok(Err(error)) => {
                    tracing::warn!(%error, %session, "opencode events: the chat's transcript stopped");
                    hub.emit("session.execution.failed", None, json!({ "sessionID": session }));
                    return;
                }
                Err(_) => return,
            }
            let view = follow.view();
            if let Some(pending) = view.info.pending_input.as_ref()
                && asked.as_deref() != Some(pending.request_id.as_str())
            {
                asked = Some(pending.request_id.clone());
                hub.emit("form.created", dir, json!({ "form": super::convert::form(&session, pending) }));
            }
            let rendered = render_entries(&view.entries, RenderOptions { include_reasoning: true, include_tools: true });
            if !primed {
                // The first view is the transcript as the prompt found it, maybe with the prompt itself.
                primed = true;
                for message in &rendered {
                    let done = !matches!(message.status, Some(MessageStatus::Streaming));
                    if message.role == MessageRole::Assistant && !done {
                        continue;
                    }
                    seen.insert(message.id.clone(), Seen { text: message.text.clone(), reasoning: message.reasoning.clone().unwrap_or_default(), done, ..Default::default() });
                }
                if rendered.iter().all(|m| seen.contains_key(&m.id)) {
                    continue;
                }
            }
            for message in rendered.iter().filter(|m| m.role == MessageRole::Assistant) {
                let id = &message.id;
                let started = seen.contains_key(id);
                let entry = seen.entry(id.clone()).or_default();
                if entry.done {
                    continue;
                }
                let base = json!({ "sessionID": session, "assistantMessageID": id });
                if !started {
                    let mut data = base.clone();
                    data["agent"] = json!("build");
                    data["started"] = json!(message.created_at);
                    if let Some(model) = &model {
                        data["model"] = model.clone();
                    }
                    hub.emit("session.step.started", dir, data);
                }
                let reasoning = message.reasoning.as_deref().unwrap_or_default();
                delta(&hub, dir, &base, "reasoning", 0, &mut entry.reasoning, reasoning);
                let ordinal = if entry.reasoning.is_empty() { 0 } else { 1 };
                delta(&hub, dir, &base, "text", ordinal, &mut entry.text, &message.text);
                tools(&hub, dir, &base, &mut entry.tools, &message.parts);
                if matches!(message.status, Some(MessageStatus::Streaming)) {
                    continue;
                }
                entry.done = true;
                if !entry.reasoning.is_empty() {
                    end(&hub, dir, &base, "reasoning", 0, &entry.reasoning);
                }
                if !entry.text.is_empty() {
                    end(&hub, dir, &base, "text", ordinal, &entry.text);
                }
                let aborted = matches!(message.status, Some(MessageStatus::Aborted));
                hub.emit("session.step.streamed", dir, base.clone());
                let mut ended = base.clone();
                ended["finish"] = json!(if aborted { "abort" } else { "stop" });
                ended["tokens"] = json!({ "input": 0, "output": 0, "reasoning": 0, "cache": { "read": 0, "write": 0 } });
                ended["cost"] = json!(0);
                hub.emit("session.step.ended", dir, ended);
                let outcome = if aborted {
                    "session.execution.interrupted"
                } else if message.errors.is_empty() {
                    "session.execution.succeeded"
                } else {
                    "session.execution.failed"
                };
                hub.emit(outcome, None, json!({ "sessionID": session }));
                return;
            }
        }
    });
}

/// A tool call is told when it shows up (`session.tool.input.started`, `.input.ended`, `.called`) and
/// again when it ends (`session.tool.success` or `.failed`).
fn tools(hub: &Hub, dir: Option<&str>, base: &Value, told: &mut HashMap<String, bool>, parts: &[zeron_doc::MessagePart]) {
    for part in parts {
        let zeron_doc::MessagePart::Tool { id, call, is_error, resolved, output, .. } = part else {
            continue;
        };
        let (name, input) = super::convert::tool_call(call);
        let with = |fields: Value| {
            let mut data = base.clone();
            data["id"] = json!(id);
            if let Value::Object(fields) = fields {
                for (k, v) in fields {
                    data[k] = v;
                }
            }
            data
        };
        if !told.contains_key(id) {
            hub.emit("session.tool.input.started", dir, with(json!({ "name": name })));
            hub.emit("session.tool.input.ended", dir, with(json!({ "text": "" })));
            hub.emit("session.tool.called", dir, with(json!({ "name": name, "input": input, "executed": true })));
            told.insert(id.clone(), false);
        }
        if *resolved && told.get(id) == Some(&false) {
            let state = super::convert::tool_state(&input, *is_error, true, output.as_deref());
            if *is_error {
                hub.emit(
                    "session.tool.failed",
                    dir,
                    with(json!({ "error": state["error"], "content": state["content"], "executed": true })),
                );
            } else {
                hub.emit("session.tool.success", dir, with(json!({ "content": state["content"], "executed": true })));
            }
            told.insert(id.clone(), true);
        }
    }
}

/// `*.started` the first time a part has text, then `*.delta` with what was added since.
fn delta(hub: &Hub, dir: Option<&str>, base: &Value, part: &str, ordinal: u32, seen: &mut String, now: &str) {
    if now.len() <= seen.len() || !now.starts_with(seen.as_str()) {
        return;
    }
    let mut data = base.clone();
    data["ordinal"] = json!(ordinal);
    if seen.is_empty() {
        hub.emit(&format!("session.{part}.started"), dir, data.clone());
    }
    data["delta"] = json!(now[seen.len()..]);
    hub.emit(&format!("session.{part}.delta"), dir, data);
    *seen = now.to_owned();
}

fn end(hub: &Hub, dir: Option<&str>, base: &Value, part: &str, ordinal: u32, text: &str) {
    let mut data = base.clone();
    data["ordinal"] = json!(ordinal);
    data["text"] = json!(text);
    hub.emit(&format!("session.{part}.ended"), dir, data);
}
