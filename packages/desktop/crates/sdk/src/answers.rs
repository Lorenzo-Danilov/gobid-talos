use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};

use serde_json::{Value, json};

use crate::link::Link;
use crate::options::{Permission, Question, ToolAnswer};

impl Link {
    pub(crate) fn answer(&self, event: &Value) -> bool {
        match event["type"].as_str() {
            Some("permission_request") => self.reply(
                event,
                "permission",
                json!({ "allow": false }),
                || self.permission(event),
            ),
            Some("tool_guard_request") => self.reply(
                event,
                "tool_guard_answer",
                json!({ "allow": false, "reason": "Il controllo dell'applicazione non e' riuscito" }),
                || self.guard(event),
            ),
            Some("program_tool_request") => self.reply(
                event,
                "program_tool_answer",
                json!({ "output": "Lo strumento non e' riuscito", "isError": true }),
                || self.run(event),
            ),
            Some("ui_request") => self.reply(
                event,
                "ui_response",
                json!({ "value": null }),
                || self.question(event),
            ),
            _ => return false,
        }
        true
    }

    fn reply(&self, event: &Value, kind: &str, otherwise: Value, decide: impl FnOnce() -> Value) {
        let decided = catch_unwind(AssertUnwindSafe(decide));
        let (mut message, panic) = match decided {
            Ok(message) => (message, None),
            Err(panic) => (otherwise, Some(panic)),
        };
        message["id"] = json!(self.next(kind));
        message["type"] = json!(kind);
        message["requestId"] = event["requestId"].clone();
        let _ = self.process.write(&message.to_string());
        if let Some(panic) = panic {
            resume_unwind(panic);
        }
    }

    fn permission(&self, event: &Value) -> Value {
        let text = |field: &str| event[field].as_str().unwrap_or_default();
        let decided = self
            .options
            .on_permission
            .as_ref()
            .map_or(Permission::Deny, |decide| {
                decide(text("action"), text("detail"))
            });
        match decided {
            Permission::Allow => json!({ "allow": true }),
            Permission::Deny => json!({ "allow": false }),
            Permission::DenyBecause(why) => json!({ "allow": false, "note": why }),
        }
    }

    fn guard(&self, event: &Value) -> Value {
        let name = event["toolName"].as_str().unwrap_or_default();
        let decided = self.options.on_tool.as_ref().map_or_else(
            || ToolAnswer::Deny("Il controllo dell'applicazione manca".into()),
            |decide| decide(name, &event["input"]),
        );
        match decided {
            ToolAnswer::Allow => json!({ "allow": true }),
            ToolAnswer::Change(input) if input.is_object() => {
                json!({ "allow": true, "input": input })
            }
            ToolAnswer::Change(_) => {
                json!({ "allow": false, "reason": "I nuovi argomenti devono essere un oggetto" })
            }
            ToolAnswer::Deny(why) => json!({ "allow": false, "reason": why }),
        }
    }

    fn run(&self, event: &Value) -> Value {
        let name = event["name"].as_str().unwrap_or_default();
        let tool = self
            .options
            .program_tools
            .iter()
            .find(|tool| tool.name == name);
        let done = tool.map_or_else(
            || Err("strumento sconosciuto".into()),
            |tool| (tool.run)(&event["input"]),
        );
        match done {
            Ok(Value::String(text)) => json!({ "output": text, "isError": false }),
            Ok(value) => json!({ "output": value.to_string(), "isError": false }),
            Err(why) => {
                json!({ "output": format!("{name} non e' riuscito: {why}"), "isError": true })
            }
        }
    }

    fn question(&self, event: &Value) -> Value {
        let select = event["kind"] == "select";
        let options: Vec<String> = event["items"]
            .as_array()
            .filter(|_| select)
            .into_iter()
            .flatten()
            .filter_map(|item| item.as_str().map(Into::into))
            .collect();
        let question = Question {
            text: event["title"].as_str().unwrap_or_default().into(),
            options,
        };
        let known = select || event["kind"] == "input";
        let said = self
            .options
            .on_question
            .as_ref()
            .filter(|_| known)
            .and_then(|decide| decide(&question));
        match said {
            Some(said) if select => {
                json!({ "value": question.options.iter().position(|option| *option == said) })
            }
            said => json!({ "value": said }),
        }
    }
}
