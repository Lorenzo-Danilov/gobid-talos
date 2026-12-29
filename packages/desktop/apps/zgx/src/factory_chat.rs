use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;

use serde_json::{Value as Json, json};

const LINES: usize = 7;
const MAX_LINE: usize = 160;
const SCREEN_LINES: usize = 9;
const MAX_REPLY: usize = 60_000;
const TALK: usize = 60;
const MAX_SAID: usize = 6_000;
const MARK: &str = "[factory:";
const TRIES: usize = 80;
const TRY_EVERY: Duration = Duration::from_millis(50);

pub async fn look(chat: String) -> Result<Json, String> {
    let rpc = crate::engine::get().current().ok_or("offline")?;
    let heard: Rc<RefCell<Option<Result<Json, String>>>> = Rc::default();
    let (seen, ended) = (heard.clone(), heard.clone());
    let watch = rpc.watch_ending(
        "WatchDocMessages",
        json!({ "chatId": chat, "openingTail": true }),
        move |item| {
            if let Some(entries) = item["reset"].as_array() {
                seen.borrow_mut().get_or_insert_with(|| Ok(told(entries)));
            }
        },
        move |why| {
            ended.borrow_mut().get_or_insert(Err(why));
        },
    );
    for _ in 0..TRIES {
        if heard.borrow().is_some() {
            break;
        }
        zgx::timer::sleep(TRY_EVERY).await;
    }
    drop(watch);
    let answer = heard.borrow_mut().take();
    answer.unwrap_or_else(|| Err("the chat didn't answer".into()))
}

fn told(entries: &[Json]) -> Json {
    let from = entries
        .iter()
        .rposition(|entry| entry["role"] == "user")
        .map_or(0, |at| at + 1);
    let turn: Vec<&Json> = entries[from..]
        .iter()
        .filter(|entry| entry["role"] == "assistant")
        .collect();
    let parts: Vec<&Json> = turn
        .iter()
        .filter_map(|entry| entry["parts"].as_array())
        .flatten()
        .collect();
    let lines: Vec<Json> = parts.iter().filter_map(|part| line(part)).collect();
    json!({
        "lines": lines[lines.len().saturating_sub(LINES)..],
        "screen": screen(&parts),
        "reply": reply(&parts),
        "talk": talk(entries),
        "made": made(entries),
        "writing": turn.last().is_none_or(|entry| entry["status"] == "streaming"),
    })
}

fn talk(entries: &[Json]) -> Json {
    let mut said: Vec<Json> = Vec::new();
    for entry in entries {
        let person = entry["role"] == "user";
        for part in entry["parts"].as_array().into_iter().flatten() {
            let step = part["kind"] == "tool" && !person;
            if step {
                match said.last_mut().filter(|last| last["from"] == "steps") {
                    Some(last) => last["n"] = json!(last["n"].as_u64().unwrap_or_default() + 1),
                    None => said.push(json!({ "from": "steps", "n": 1 })),
                }
                continue;
            }
            let text = part["text"].as_str().unwrap_or_default();
            let text = if person { asked(text) } else { spoken(text) };
            if part["kind"] == "text" && !text.is_empty() {
                let from = if person { "person" } else { "agent" };
                said.push(json!({ "from": from, "text": text }));
            }
        }
    }
    json!(said[said.len().saturating_sub(TALK)..])
}

fn asked(text: &str) -> String {
    let own = text
        .rsplit_once(talos_factory::SAID)
        .map_or(text, |(_, own)| own);
    own.trim().chars().take(MAX_SAID).collect()
}

fn spoken(text: &str) -> String {
    let kept: Vec<&str> = text
        .lines()
        .filter(|line| !line.trim_start().starts_with(MARK))
        .collect();
    kept.join("\n").trim().chars().take(MAX_SAID).collect()
}

fn made(entries: &[Json]) -> Json {
    let mut paths: Vec<&str> = Vec::new();
    let parts = entries
        .iter()
        .filter(|entry| entry["role"] == "assistant")
        .filter_map(|entry| entry["parts"].as_array())
        .flatten();
    for part in parts {
        let call = &part["call"];
        let writes = matches!(
            call["kind"].as_str(),
            Some("writeFile" | "editFile" | "applyPatch")
        );
        let path = call["path"].as_str().unwrap_or_default();
        if writes && !path.is_empty() && !paths.contains(&path) {
            paths.push(path);
        }
    }
    json!(paths)
}

fn reply(parts: &[&Json]) -> String {
    let texts = |parts: &[&Json]| {
        let said: Vec<&str> = parts
            .iter()
            .filter(|part| part["kind"] == "text")
            .filter_map(|part| part["text"].as_str())
            .filter(|text| !text.trim().is_empty())
            .collect();
        said.join("\n\n")
    };
    let last_tool = parts
        .iter()
        .rposition(|part| part["kind"] == "tool")
        .map_or(0, |at| at + 1);
    let last = texts(&parts[last_tool..]);
    let said = if last.is_empty() { texts(parts) } else { last };
    let skip = said.chars().count().saturating_sub(MAX_REPLY);
    said.chars().skip(skip).collect()
}

fn screen(parts: &[&Json]) -> Json {
    parts
        .iter()
        .rev()
        .filter(|part| part["kind"] == "tool")
        .find_map(|part| shown(part))
        .unwrap_or(Json::Null)
}

fn shown(part: &Json) -> Option<Json> {
    let call = &part["call"];
    let text = |key: &str| call[key].as_str().unwrap_or_default();
    let output = part["output"].as_str().unwrap_or_default();
    let (kind, title, body) = match call["kind"].as_str()? {
        "writeFile" => ("code", file_name(text("path")), text("content")),
        "editFile" => ("code", file_name(text("path")), text("new_string")),
        "exec" => ("run", text("command"), output),
        "webFetch" => ("web", text("url"), output),
        "webSearch" => ("web", text("query"), output),
        _ => return None,
    };
    let all: Vec<&str> = body.lines().collect();
    let from = if kind == "web" {
        0
    } else {
        all.len().saturating_sub(SCREEN_LINES)
    };
    let lines: Vec<String> = all
        .iter()
        .skip(from)
        .take(SCREEN_LINES)
        .map(|line| plain(line))
        .collect();
    Some(
        json!({ "kind": kind, "title": plain(title.lines().next().unwrap_or_default()), "from": from + 1, "lines": lines }),
    )
}

fn file_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

fn plain(line: &str) -> String {
    let mut out = String::new();
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            chars.by_ref().find(|c| c.is_ascii_alphabetic());
        } else if c == '\t' {
            out.push_str("  ");
        } else if !c.is_control() {
            out.push(c);
        }
    }
    out.chars().take(MAX_LINE).collect()
}

fn line(part: &Json) -> Option<Json> {
    let (kind, text) = match part["kind"].as_str()? {
        "text" => (
            "say",
            part["text"]
                .as_str()?
                .lines()
                .rfind(|line| !line.trim().is_empty())?,
        ),
        "reasoning" => ("think", ""),
        "tool" => tool(&part["call"]),
        _ => return None,
    };
    let text: String = text
        .lines()
        .next()
        .unwrap_or_default()
        .trim()
        .chars()
        .take(MAX_LINE)
        .collect();
    Some(json!({ "kind": kind, "text": text }))
}

fn tool(call: &Json) -> (&'static str, &str) {
    let text = |key: &str| call[key].as_str().unwrap_or_default();
    match call["kind"].as_str().unwrap_or_default() {
        "exec" => ("run", text("command")),
        "readFile" => ("read", text("path")),
        "writeFile" | "editFile" | "applyPatch" => ("write", text("path")),
        "search" | "glob" => ("search", text("pattern")),
        "webFetch" => ("web", text("url")),
        "webSearch" => ("web", text("query")),
        "todo" => ("plan", ""),
        "mcp" => ("tool", text("tool")),
        _ => ("tool", text("name")),
    }
}

#[cfg(test)]
mod tests {
    use zeron_proto::ToolCall;

    use super::*;

    fn entry(role: &str, status: &str, parts: Json) -> Json {
        json!({ "id": "e", "role": role, "status": status, "parts": parts })
    }

    fn call(call: ToolCall) -> Json {
        json!({ "id": "t", "kind": "tool", "call": call })
    }

    #[test]
    fn the_reply_is_what_the_agent_says_after_its_last_tool() {
        let entries = [
            entry(
                "assistant",
                "complete",
                json!([{ "kind": "text", "text": "An older turn" }]),
            ),
            entry(
                "user",
                "complete",
                json!([{ "kind": "text", "text": "Plan it" }]),
            ),
            entry(
                "assistant",
                "complete",
                json!([
                    { "kind": "reasoning", "text": "Secret thoughts" },
                    { "kind": "text", "text": "I look first." },
                    call(ToolCall::ReadFile { path: "src/theme.ts".into() }),
                    call(ToolCall::Exec { command: "bun test\n--quiet".into() }),
                    { "kind": "text", "text": "A switch.\n[factory: next approve]\n" },
                ]),
            ),
        ];
        let told = told(&entries);
        assert_eq!(told["reply"], "A switch.\n[factory: next approve]\n");
        assert_eq!(told["writing"], false);
        assert_eq!(
            told["lines"],
            json!([
                { "kind": "think", "text": "" },
                { "kind": "say", "text": "I look first." },
                { "kind": "read", "text": "src/theme.ts" },
                { "kind": "run", "text": "bun test" },
                { "kind": "say", "text": "[factory: next approve]" },
            ])
        );
    }

    #[test]
    fn an_agent_at_work_or_not_started_has_no_end_yet() {
        let asked = entry(
            "user",
            "complete",
            json!([{ "kind": "text", "text": "Plan it" }]),
        );
        assert_eq!(told(std::slice::from_ref(&asked))["writing"], true);
        let busy = entry(
            "assistant",
            "streaming",
            json!([{ "kind": "text", "text": "I'll " }]),
        );
        assert_eq!(told(&[asked, busy])["writing"], true);
    }

    #[test]
    fn the_app_s_own_frames_are_understood() {
        let frames: Json = serde_json::from_str(include_str!("live_frames_fixture.json")).unwrap();
        let first = told(frames["steps"][0]["frame"]["reset"].as_array().unwrap());
        assert_eq!(
            first,
            json!({
                "lines": [{ "kind": "say", "text": "I'll" }],
                "screen": null,
                "reply": "I'll ",
                "talk": [
                    { "from": "person", "text": "Run the tests, then say how it went." },
                    { "from": "agent", "text": "I'll" },
                ],
                "made": [],
                "writing": true,
            })
        );
    }

    #[test]
    fn the_screen_shows_the_last_thing_done() {
        let write = |content: String| {
            call(ToolCall::WriteFile {
                path: "src/a/theme.ts".into(),
                content: Some(content),
            })
        };
        let twelve: Vec<String> = (1..=12).map(|n| format!("line {n}")).collect();
        let wrote = write(twelve.join("\n"));
        let read = call(ToolCall::ReadFile { path: "x".into() });
        let code = screen(&[&wrote, &read]);
        assert_eq!(
            (&code["kind"], &code["title"], &code["from"]),
            (&json!("code"), &json!("theme.ts"), &json!(4))
        );
        assert_eq!(code["lines"][8], "line 12");
        let edit = call(ToolCall::EditFile {
            path: "b.rs".into(),
            old_string: None,
            new_string: Some("let a = 1;".into()),
        });
        assert_eq!(screen(&[&edit])["lines"], json!(["let a = 1;"]));
        let mut run = call(ToolCall::Exec {
            command: "bun test\n--quiet".into(),
        });
        run["output"] = json!("\u{1b}[32mok\u{1b}[0m\tone");
        assert_eq!(
            screen(&[&wrote, &run]),
            json!({ "kind": "run", "title": "bun test", "from": 1, "lines": ["ok  one"] })
        );
        assert_eq!(screen(&[&read]), Json::Null);
    }

    #[test]
    fn the_talk_is_what_the_two_say_and_the_files_are_what_was_written() {
        let intro = format!("You are the Planner.\n\n{}\n\nHello", talos_factory::SAID);
        let write = |path: &str| {
            call(ToolCall::WriteFile {
                path: path.into(),
                content: Some("x".into()),
            })
        };
        let entries = [
            entry(
                "user",
                "complete",
                json!([{ "kind": "text", "text": intro }]),
            ),
            entry(
                "assistant",
                "complete",
                json!([
                    { "kind": "text", "text": "On it." },
                    write("a.md"),
                    write("b.md"),
                    write("a.md"),
                    { "kind": "text", "text": "Done.\n[factory: learned Two themes]" },
                ]),
            ),
        ];
        let told = told(&entries);
        assert_eq!(
            told["talk"],
            json!([
                { "from": "person", "text": "Hello" },
                { "from": "agent", "text": "On it." },
                { "from": "steps", "n": 3 },
                { "from": "agent", "text": "Done." },
            ])
        );
        assert_eq!(told["made"], json!(["a.md", "b.md"]));
    }
}
