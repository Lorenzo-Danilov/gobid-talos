//! The `/api/...` routes, after authorization. Each maps one OpenCode operation (its `operationId` in
//! `packages/protocol/openapi.json`) onto Zeron.

use hyper::body::Incoming;
use hyper::{Method, Request, Response, StatusCode};
use serde_json::{Value, json};
use zeron_doc::TranscriptWindow;
use zeron_proto::{Chat, SessionStatus};

use super::{Body, State, convert, error, info, json_response};
use crate::transcript::{RenderOptions, render_entries};
use crate::zeron::session_for;

/// The value of `key` in the request's query, percent-decoded.
fn query(request: &Request<Incoming>, key: &str) -> Option<String> {
    request.uri().query()?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        (super::auth::percent_decode(k) == key).then(|| super::auth::percent_decode(&v.replace('+', " ")))
    })
}

/// The directory a request runs in: OpenCode sends it as `location[directory]` (a deep object).
fn location_of(request: &Request<Incoming>) -> Option<String> {
    query(request, "location[directory]")
        .or_else(|| query(request, "location.directory"))
        .or_else(|| query(request, "location"))
        .filter(|d| !d.is_empty())
}

fn ok(value: Value) -> Response<Body> {
    json_response(StatusCode::OK, &value)
}

fn failed(err: anyhow::Error) -> Response<Body> {
    error(StatusCode::INTERNAL_SERVER_ERROR, "UnknownError", &format!("{err:#}"))
}

fn no_session(id: &str) -> Response<Body> {
    error(StatusCode::NOT_FOUND, "NotFoundError", &format!("Session not found: {id}"))
}

pub(super) async fn route(state: &State, method: Method, path: &str, request: Request<Incoming>) -> Response<Body> {
    let parts: Vec<&str> = path.trim_start_matches("/api").split('/').filter(|p| !p.is_empty()).collect();
    let result = match (&method, parts.as_slice()) {
        // server.info
        (&Method::GET, ["info"]) => Ok(ok(info(state))),
        // server.pair
        (&Method::POST, ["pair"]) => {
            let (code, expires_in) = state.issue_pairing();
            Ok(ok(json!({ "code": code, "expires_in": expires_in })))
        }
        // location.get
        (&Method::GET, ["location"]) => location(state, location_of(&request)).await,
        // project.list
        (&Method::GET, ["project"]) => projects(state).await,
        // model.list
        (&Method::GET, ["model"]) => models(state, location_of(&request)).await,
        (&Method::GET, ["model", "default"]) => default_model(state, location_of(&request)).await,
        // session.list
        (&Method::GET, ["session"]) => sessions(state, &request).await,
        // session.active
        (&Method::GET, ["session", "active"]) => active(state).await,
        // session.get
        (&Method::GET, ["session", id]) => session(state, id).await,
        // session.message.list
        (&Method::GET, ["session", id, "message"]) => {
            let limit = query(&request, "limit").and_then(|l| l.parse().ok()).unwrap_or(100usize);
            let oldest_first = query(&request, "order").as_deref() == Some("asc");
            messages(state, id, limit, oldest_first).await
        }
        // session.message.get: one message, by Zeron's id or the one the client gave its prompt.
        (&Method::GET, ["session", id, "message", message]) => one_message(state, id, message).await,
        // event.subscribe
        (&Method::GET, ["event"]) => Ok(state.hub.stream()),
        // session.create
        (&Method::POST, ["session"]) => {
            let here = location_of(&request);
            let mut body = body(request).await;
            if body.pointer("/location/directory").is_none()
                && let Some(directory) = here
            {
                body["location"] = json!({ "directory": directory });
            }
            create(state, body).await
        }
        // session.prompt
        (&Method::POST, ["session", id, "prompt"]) => prompt(state, id, body(request).await).await,
        // session.interrupt
        (&Method::POST, ["session", id, "interrupt"]) => {
            let done = state.tools.call("interrupt_chat", json!({ "chat": id })).await.is_ok();
            Ok(ok(json!({ "interrupted": done })))
        }
        // session.update
        (&Method::PATCH, ["session", id]) => update(state, id, body(request).await).await,
        // session.remove: Zeron keeps its chats; removing one archives it.
        (&Method::DELETE, ["session", id]) => remove(state, id).await,
        // session.form.list / session.form.get: a question set the chat waits on.
        (&Method::GET, ["session", id, "form"]) => forms(state, id, None).await,
        (&Method::GET, ["session", id, "form", form]) => forms(state, id, Some(form)).await,
        // form.list: every chat's.
        (&Method::GET, ["form"]) => all_forms(state).await,
        // session.form.reply
        (&Method::POST, ["session", id, "form", form, "reply"]) => reply(state, id, form, body(request).await).await,
        // session.form.cancel: Zeron's agents wait for an answer; dismissing the form leaves it waiting.
        (&Method::DELETE, ["session", id, "form", form]) => {
            state.hub.emit("form.cancelled", None, json!({ "id": form, "sessionID": id }));
            Ok(no_content())
        }
        // Zeron asks approvals as questions (forms); nothing waits as an OpenCode permission or inbox item.
        (&Method::GET, ["session", _, "permission" | "inbox"]) => Ok(ok(json!({ "data": [] }))),
        (&Method::GET, ["permission", "request" | "saved"]) => Ok(ok(json!({ "location": here(&request), "data": [] }))),
        // What the web app asks at start that Zeron has no counterpart for: answered as an OpenCode server
        // with nothing configured answers (Zeron's agents, models and accounts live in Zeron itself).
        // provider.list: Zeron's agents, each a connected provider of its models.
        (&Method::GET, ["provider"]) => providers(state, &request).await,
        (&Method::GET, ["command" | "integration"]) => {
            Ok(ok(json!({ "location": here(&request), "data": [] })))
        }
        (&Method::GET, ["vcs"]) => Ok(ok(json!({ "location": here(&request), "data": { "branch": {} } }))),
        (&Method::GET, ["config"]) => Ok(ok(json!([]))),
        (&Method::GET, ["experimental", "automation"]) => Ok(ok(json!({ "data": [] }))),
        (&Method::GET, ["experimental", "flag"]) => Ok(ok(json!({
            "location": here(&request),
            "data": { "full_codemode": false, "mcp_apps": false, "env_secrets": false, "sidebar_multi_select": false, "no_project": false },
        }))),
        // experimental.job.list: Zeron's background work isn't listed as OpenCode jobs.
        (&Method::GET, ["experimental", "job"]) => Ok(ok(json!({ "data": [] }))),
        // session.inbox.cancel: a Zeron message is sent at once, so there is no queue to take it from.
        (&Method::DELETE, ["session", _, "inbox", _]) => Ok(no_content()),
        // agent.list: Zeron's agents are its harnesses (OpenCode's providers); one primary agent runs them.
        (&Method::GET, ["agent"]) => Ok(ok(json!({ "location": here(&request), "data": [build_agent()] }))),
        // session.switchAgent: the one agent is always on.
        (&Method::POST, ["session", id, "agent"]) => switch_agent(state, id).await,
        // session.switchModel
        (&Method::POST, ["session", id, "model"]) => switch_model(state, id, body(request).await).await,
        // experimental.session.wait: until the chat's turn is over.
        (&Method::POST, ["experimental", "session", id, "wait"]) => wait(state, id).await,
        _ => {
            tracing::info!(%method, path, "opencode server: route not on Zeron yet");
            Ok(error(StatusCode::NOT_FOUND, "NotFoundError", &format!("{method} {path} isn't available on Zeron yet")))
        }
    };
    result.unwrap_or_else(|err| {
        tracing::warn!(%method, path, error = %format!("{err:#}"), "opencode server: request failed");
        failed(err)
    })
}

async fn pending(state: &State, chat: &Chat) -> anyhow::Result<Option<zeron_doc::PendingInput>> {
    Ok(state.zeron.window_of(chat, TranscriptWindow::tail(1)).await?.info.pending_input)
}

async fn forms(state: &State, id: &str, only: Option<&str>) -> anyhow::Result<Response<Body>> {
    let Some(chat) = find_chat(state, id).await? else {
        return Ok(no_session(id));
    };
    let form = pending(state, &chat).await?.map(|p| convert::form(id, &p));
    match only {
        None => Ok(ok(json!({ "data": form.into_iter().collect::<Vec<_>>() }))),
        Some(wanted) => match form.filter(|f| f["id"] == wanted) {
            Some(form) => Ok(ok(json!({ "data": form }))),
            None => Ok(error(StatusCode::NOT_FOUND, "NotFoundError", &format!("Form not found: {wanted}"))),
        },
    }
}

async fn all_forms(state: &State) -> anyhow::Result<Response<Body>> {
    let (chats, running) = tokio::try_join!(local_chats(state), state.zeron.sessions())?;
    let mut data = Vec::new();
    for chat in chats.iter().filter(|c| matches!(session_for(&running, c).map(|s| s.status), Some(SessionStatus::AwaitingInput))) {
        if let Some(p) = pending(state, chat).await? {
            data.push(convert::form(&chat.id, &p));
        }
    }
    Ok(ok(json!({ "location": { "directory": convert::home() }, "data": data })))
}

async fn reply(state: &State, id: &str, form: &str, body: Value) -> anyhow::Result<Response<Body>> {
    let answer = body.get("answer").cloned().unwrap_or_else(|| json!({}));
    state
        .tools
        .call(
            "respond_to_input",
            json!({ "chat": id, "request_id": form, "answers": convert::answers(&answer) }),
        )
        .await
        .map_err(anyhow::Error::msg)?;
    state.hub.emit("form.replied", None, json!({ "id": form, "sessionID": id, "answer": answer }));
    Ok(no_content())
}

/// The `location` a location-scoped list answers for: the one asked, or the home folder.
fn here(request: &Request<Incoming>) -> Value {
    json!({ "directory": location_of(request).unwrap_or_else(convert::home) })
}

async fn switch_agent(state: &State, id: &str) -> anyhow::Result<Response<Body>> {
    Ok(match find_chat(state, id).await? {
        Some(_) => no_content(),
        None => no_session(id),
    })
}

async fn wait(state: &State, id: &str) -> anyhow::Result<Response<Body>> {
    state.tools.call("wait_for_turn", json!({ "chat": id, "timeout_secs": 3600 })).await.map_err(anyhow::Error::msg)?;
    Ok(no_content())
}

fn build_agent() -> Value {
    json!({
        "id": "build",
        "name": "build",
        "description": "Zeron's agent: the chat's own harness and model do the work.",
        "request": {},
        "mode": "primary",
        "hidden": false,
        "permissions": [],
    })
}

/// session.switchModel: the chat's harness (`providerID`), model and reasoning (`variant`).
async fn switch_model(state: &State, id: &str, body: Value) -> anyhow::Result<Response<Body>> {
    let Some(chat) = find_chat(state, id).await? else {
        return Ok(no_session(id));
    };
    let model = body.get("model").cloned().unwrap_or_default();
    let mut config = match &chat.config {
        Some(config) => serde_json::to_value(config)?,
        None => json!({ "sandbox": "workspace-write" }),
    };
    if let Some(harness) = text(&model, "providerID") {
        if config["harness"].as_str() != Some(harness.as_str()) {
            // Another harness's options don't carry over.
            config["modelOptions"] = json!({});
            config["reasoning"] = Value::Null;
        }
        config["harness"] = json!(harness);
    }
    if let Some(model_id) = text(&model, "id") {
        config["model"] = json!(model_id);
    }
    if let Some(variant) = text(&model, "variant") {
        config["reasoning"] = json!(variant);
    }
    state.zeron.mutate(json!({ "op": "setChatConfig", "chatId": id, "config": config })).await?;
    Ok(no_content())
}

async fn remove(state: &State, id: &str) -> anyhow::Result<Response<Body>> {
    if find_chat(state, id).await?.is_none() {
        return Ok(no_session(id));
    }
    state.tools.call("archive_chat", json!({ "chat": id, "archived": true })).await.map_err(anyhow::Error::msg)?;
    state.hub.emit("session.deleted", None, json!({ "sessionID": id }));
    Ok(no_content())
}

fn no_content() -> Response<Body> {
    Response::builder().status(StatusCode::NO_CONTENT).body(super::empty()).unwrap()
}

/// A request's JSON body; an empty or unreadable one is `{}`.
async fn body(request: Request<Incoming>) -> Value {
    use http_body_util::BodyExt;
    match request.into_body().collect().await {
        Ok(collected) => serde_json::from_slice(&collected.to_bytes()).unwrap_or_else(|_| json!({})),
        Err(_) => json!({}),
    }
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_owned)
}

/// session.create: a Zeron chat with the model's agent (`providerID`) and model, in the folder asked for.
async fn create(state: &State, body: Value) -> anyhow::Result<Response<Body>> {
    let model = body.get("model").filter(|m| m.is_object());
    let mut args = json!({});
    if let Some(model) = model {
        if let Some(harness) = text(model, "providerID") {
            args["harness"] = json!(harness);
        }
        if let Some(id) = text(model, "id") {
            args["model"] = json!(id);
        }
        if let Some(variant) = text(model, "variant") {
            args["reasoning"] = json!(variant);
        }
    }
    if let Some(title) = text(&body, "title") {
        args["title"] = json!(title);
    }
    if let Some(parent) = text(&body, "parentID") {
        args["parent"] = json!(parent);
    }
    let directory = body.get("location").and_then(|l| text(l, "directory")).unwrap_or_else(convert::home);
    args["cwd"] = json!(directory);
    let created = state.tools.call("create_chat", args).await.map_err(anyhow::Error::msg)?;
    let id = created["chatId"].as_str().ok_or_else(|| anyhow::anyhow!("Zeron didn't say which chat it made"))?.to_owned();
    let Some(chat) = find_chat(state, &id).await? else {
        return Ok(no_session(&id));
    };
    let spaces = state.zeron.spaces().await?;
    let session = convert::session(&chat, &spaces, false);
    let mut event = json!({
        "sessionID": id,
        "projectID": session["projectID"],
        "location": session["location"],
        "subpath": "",
    });
    for key in ["title", "model", "parentID"] {
        if let Some(value) = session.get(key) {
            event[key] = value.clone();
        }
    }
    state.hub.emit("session.created", Some(&convert::chat_directory(&chat, &spaces)), event);
    Ok(ok(json!({ "data": session })))
}

/// session.prompt: the text goes to the chat as a message; the reply is told on the event stream.
async fn prompt(state: &State, id: &str, body: Value) -> anyhow::Result<Response<Body>> {
    let Some(chat) = find_chat(state, id).await? else {
        return Ok(no_session(id));
    };
    let text = text(&body, "text").ok_or_else(|| anyhow::anyhow!("A prompt needs text"))?;
    let spaces = state.zeron.spaces().await?;
    let directory = convert::chat_directory(&chat, &spaces);
    let inbox = text_or(&body, "id").unwrap_or_else(|| state.hub.id("msg"));
    let created = chrono::Utc::now().timestamp_millis();
    let item = json!({ "type": "user", "payload": { "text": text }, "delivery": "steer" });
    state.hub.emit(
        "session.inbox.enqueued",
        Some(&directory),
        json!({ "inboxID": inbox, "sessionID": id, "item": item }),
    );
    events_follow(state, &chat, directory.clone());
    let sent = state
        .tools
        .call("send_message", json!({ "chat": id, "text": text }))
        .await
        .map_err(anyhow::Error::msg)?;
    // The client finds its prompt again by the id it chose, in the events and in the message list.
    if let Some(message) = sent.pointer("/sent/messageId").and_then(Value::as_str) {
        state.hub.alias(message, &inbox);
    }
    state.hub.emit("session.inbox.delivered", Some(&directory), json!({ "sessionID": id, "inboxID": inbox }));
    Ok(ok(json!({ "data": {
        "id": inbox,
        "sessionID": id,
        "time": { "created": created },
        "type": "user",
        "payload": { "text": text },
        "delivery": "steer",
    } })))
}

fn text_or(value: &Value, key: &str) -> Option<String> {
    text(value, key)
}

fn events_follow(state: &State, chat: &Chat, directory: String) {
    super::events::follow_turn(state.hub.clone(), state.zeron.clone(), chat.id.clone(), directory, convert::model_ref(chat));
}

/// session.update: the title and the archived flag.
async fn update(state: &State, id: &str, body: Value) -> anyhow::Result<Response<Body>> {
    if find_chat(state, id).await?.is_none() {
        return Ok(no_session(id));
    }
    if let Some(title) = text(&body, "title") {
        state.zeron.mutate(json!({ "op": "renameChat", "chatId": id, "title": title })).await?;
        state.hub.emit("session.renamed", None, json!({ "sessionID": id, "title": title }));
    }
    if let Some(archived) = body.get("archived").and_then(Value::as_bool) {
        state.tools.call("archive_chat", json!({ "chat": id, "archived": archived })).await.map_err(anyhow::Error::msg)?;
    }
    Ok(no_content())
}

async fn location(state: &State, location: Option<String>) -> anyhow::Result<Response<Body>> {
    let spaces = state.zeron.spaces().await?;
    let directory = location.filter(|l| !l.is_empty()).unwrap_or_else(convert::home);
    Ok(ok(convert::location(&directory, &spaces)))
}

async fn projects(state: &State) -> anyhow::Result<Response<Body>> {
    let device = state.zeron.local_device_id().await?;
    let spaces = state.zeron.spaces().await?;
    Ok(ok(Value::Array(
        spaces.iter().filter(|s| s.device_id == device).map(convert::project).collect(),
    )))
}

async fn providers(state: &State, request: &Request<Incoming>) -> anyhow::Result<Response<Body>> {
    let (_, data) = catalog(state).await?;
    Ok(ok(json!({ "location": here(request), "data": data })))
}

/// Reads the catalog once the server is up, so the first model picker opens on a ready list.
pub(super) fn warm(state: std::sync::Arc<State>) {
    tokio::spawn(async move {
        let started = std::time::Instant::now();
        match catalog(&state).await {
            Ok((models, providers)) => tracing::info!(
                models = models.len(),
                providers = providers.len(),
                secs = started.elapsed().as_secs_f32(),
                "opencode server: model catalog ready"
            ),
            Err(error) => tracing::warn!(%error, "opencode server: couldn't read the model catalog yet"),
        }
    });
}

/// A catalog younger than this is answered as is; an older one is answered and read again behind it.
const MODELS_FRESH: std::time::Duration = std::time::Duration::from_secs(300);
/// How long one agent may take to list its models before it is left out of this read.
const MODELS_PER_AGENT: std::time::Duration = std::time::Duration::from_secs(10);

/// Every enabled agent's models, all asked at once (a slow, signed-out or offline agent is left out),
/// and the agents themselves as OpenCode providers.
async fn read_models(zeron: &crate::zeron::Zeron) -> anyhow::Result<(Vec<Value>, Vec<Value>)> {
    let harnesses: Vec<_> = zeron.harnesses().await?.into_iter().filter(|h| h.installed && h.enabled != Some(false)).collect();
    let providers: Vec<Value> = harnesses
        .iter()
        .map(|h| {
            let id = h.id.as_str();
            json!({ "id": id, "canonical": id, "integrationID": id, "name": h.name, "activation": "enabled" })
        })
        .collect();
    let lists = futures::future::join_all(harnesses.iter().map(|h| async move {
        match tokio::time::timeout(MODELS_PER_AGENT, zeron.models(h.id)).await {
            Ok(Ok(models)) => models.iter().map(|m| convert::model(h.id.as_str(), m)).collect(),
            Ok(Err(error)) => {
                tracing::debug!(harness = h.id.as_str(), %error, "opencode server: no models from this agent");
                Vec::new()
            }
            Err(_) => {
                tracing::info!(harness = h.id.as_str(), "opencode server: agent too slow to list its models, left out");
                Vec::new()
            }
        }
    }))
    .await;
    Ok((lists.into_iter().flatten().collect(), providers))
}

type Catalog = (Vec<Value>, Vec<Value>);

async fn catalog(state: &State) -> anyhow::Result<Catalog> {
    let mut cache = state.models.lock().await;
    match cache.as_ref() {
        Some((at, data)) if at.elapsed() < MODELS_FRESH => Ok(data.clone()),
        Some((_, data)) => {
            let stale = data.clone();
            // Answer now with what was read last; read again behind it.
            *cache = Some((std::time::Instant::now(), stale.clone()));
            let (zeron, slot) = (state.zeron.clone(), state.models.clone());
            tokio::spawn(async move {
                if let Ok(data) = read_models(&zeron).await {
                    *slot.lock().await = Some((std::time::Instant::now(), data));
                }
            });
            Ok(stale)
        }
        None => {
            let data = read_models(&state.zeron).await?;
            *cache = Some((std::time::Instant::now(), data.clone()));
            Ok(data)
        }
    }
}

async fn models(state: &State, location: Option<String>) -> anyhow::Result<Response<Body>> {
    let directory = location.filter(|l| !l.is_empty()).unwrap_or_else(convert::home);
    let (data, _) = catalog(state).await?;
    Ok(ok(json!({ "location": { "directory": directory }, "data": data })))
}

/// model.default: Talos's first model, else the first there is.
async fn default_model(state: &State, location: Option<String>) -> anyhow::Result<Response<Body>> {
    let directory = location.filter(|l| !l.is_empty()).unwrap_or_else(convert::home);
    let (data, _) = catalog(state).await?;
    let chosen = data.iter().find(|m| m["providerID"] == "talos").or_else(|| data.first()).cloned();
    Ok(ok(json!({ "location": { "directory": directory }, "data": chosen })))
}

fn busy(status: Option<SessionStatus>) -> bool {
    matches!(status, Some(SessionStatus::Working | SessionStatus::AwaitingInput))
}

async fn local_chats(state: &State) -> anyhow::Result<Vec<Chat>> {
    let device = state.zeron.local_device_id().await?;
    let mut chats = state.zeron.chats().await?;
    chats.retain(|c| c.device_id == device);
    Ok(chats)
}

async fn sessions(state: &State, request: &Request<Incoming>) -> anyhow::Result<Response<Body>> {
    let (mut chats, spaces, running) =
        tokio::try_join!(local_chats(state), state.zeron.spaces(), state.zeron.sessions())?;
    let archived = query(request, "archived").as_deref() == Some("true");
    chats.retain(|c| c.archived == archived);
    if let Some(directory) = query(request, "directory").filter(|d| !d.is_empty()) {
        chats.retain(|c| convert::chat_directory(c, &spaces) == directory);
    }
    match query(request, "parentID").filter(|p| !p.is_empty()).as_deref() {
        // `parentID: null` asks for top-level sessions only.
        Some("null") => chats.retain(|c| c.parent_chat_id.is_none()),
        Some(parent) => chats.retain(|c| c.parent_chat_id.as_deref() == Some(parent)),
        None => {}
    }
    if let Some(project) = query(request, "project").filter(|p| !p.is_empty()) {
        chats.retain(|c| convert::session(c, &spaces, false)["projectID"] == project.as_str());
    }
    if let Some(search) = query(request, "search").map(|s| s.to_lowercase()).filter(|s| !s.is_empty()) {
        chats.retain(|c| c.title.as_deref().unwrap_or_default().to_lowercase().contains(&search));
    }
    chats.sort_by_key(|c| std::cmp::Reverse(c.last_message_at.unwrap_or(c.created_at)));
    if query(request, "order").as_deref() == Some("asc") {
        chats.reverse();
    }
    let limit = query(request, "limit").and_then(|l| l.parse().ok()).unwrap_or(50usize);
    let data: Vec<Value> = chats
        .iter()
        .take(limit)
        .map(|c| convert::session(c, &spaces, busy(session_for(&running, c).map(|s| s.status))))
        .collect();
    Ok(ok(json!({ "data": data, "cursor": { "previous": null, "next": null } })))
}

async fn active(state: &State) -> anyhow::Result<Response<Body>> {
    let (chats, running) = tokio::try_join!(local_chats(state), state.zeron.sessions())?;
    let mut data = serde_json::Map::new();
    for chat in &chats {
        if let Some(session) = session_for(&running, chat).filter(|s| busy(Some(s.status))) {
            data.insert(chat.id.clone(), json!({ "time": { "busy": session.updated_at.timestamp_millis() } }));
        }
    }
    Ok(ok(json!({ "data": data })))
}

async fn find_chat(state: &State, id: &str) -> anyhow::Result<Option<Chat>> {
    Ok(state.zeron.chats().await?.into_iter().find(|c| c.id == id))
}

async fn session(state: &State, id: &str) -> anyhow::Result<Response<Body>> {
    let Some(chat) = find_chat(state, id).await? else {
        return Ok(no_session(id));
    };
    let (spaces, running) = tokio::try_join!(state.zeron.spaces(), state.zeron.sessions())?;
    let busy = busy(session_for(&running, &chat).map(|s| s.status));
    Ok(ok(json!({ "data": convert::session(&chat, &spaces, busy) })))
}

async fn one_message(state: &State, id: &str, wanted: &str) -> anyhow::Result<Response<Body>> {
    let Some(chat) = find_chat(state, id).await? else {
        return Ok(no_session(id));
    };
    let view = state.zeron.window_of(&chat, TranscriptWindow { limit: 500, offset: 0, after: None }).await?;
    let rendered = render_entries(&view.entries, RenderOptions { include_reasoning: true, include_tools: true });
    let model = convert::model_ref(&chat);
    let found = rendered.iter().flat_map(|m| convert::messages(m, model.as_ref())).find_map(|mut m| {
        let zeron = m["id"].as_str()?.to_owned();
        let named = state.hub.name(&zeron);
        (zeron == wanted || named == wanted).then(|| {
            m["id"] = json!(named);
            m
        })
    });
    Ok(match found {
        Some(message) => ok(json!({ "data": message })),
        None => error(StatusCode::NOT_FOUND, "NotFoundError", &format!("Message not found: {wanted}")),
    })
}

async fn messages(state: &State, id: &str, limit: usize, oldest_first: bool) -> anyhow::Result<Response<Body>> {
    let Some(chat) = find_chat(state, id).await? else {
        return Ok(no_session(id));
    };
    let view = state
        .zeron
        .window_of(&chat, TranscriptWindow { limit: limit.clamp(1, 500), offset: 0, after: None })
        .await?;
    let rendered = render_entries(&view.entries, RenderOptions { include_reasoning: true, include_tools: true });
    let model = convert::model_ref(&chat);
    let mut data: Vec<Value> = rendered.iter().flat_map(|m| convert::messages(m, model.as_ref())).collect();
    for message in data.iter_mut().filter(|m| m["type"] == "user") {
        if let Some(zeron) = message["id"].as_str() {
            message["id"] = json!(state.hub.name(zeron));
        }
    }
    // OpenCode lists the newest first unless asked otherwise.
    if !oldest_first {
        data.reverse();
    }
    Ok(ok(json!({ "data": data, "cursor": { "previous": null, "next": null } })))
}
