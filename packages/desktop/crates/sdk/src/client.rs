use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::chat::{
    Answer, ChatSummary, CommandSummary, ModelState, RewindPoint, RewindScope, RunEnding,
    StepState, StepTarget,
};
use crate::error::{Error, Result, incomplete};
use crate::image::Image;
use crate::link::Link;
use crate::options::Options;

const PROTOCOL: &str = "gobidgroup.talos-rpc";
const NEEDED: [&str; 3] = ["prompt", "integration", "tool_guard"];
const MAX_IMAGES: usize = 10;

type Observe<'a> = Box<dyn FnMut(&Value) + 'a>;

#[derive(Default)]
pub struct Ask<'a> {
    pub schema: Option<Value>,
    pub images: Vec<Image>,
    pub step: Option<StepTarget>,
    pub on_event: Option<Observe<'a>>,
}

pub struct Talos {
    link: Arc<Link>,
    reader: Option<JoinHandle<()>>,
}

impl Talos {
    pub fn start(options: Options) -> Result<Self> {
        let arguments = options.arguments()?;
        let (link, reader) = Link::open(options, &arguments)?;
        let talos = Self {
            link,
            reader: Some(reader),
        };
        talos.prepare()?;
        Ok(talos)
    }

    pub fn ask(&self, text: &str) -> Result<Answer> {
        self.ask_with(text, Ask::default())
    }

    pub fn ask_with(&self, text: &str, mut ask: Ask<'_>) -> Result<Answer> {
        if ask.images.len() > MAX_IMAGES {
            return Err(Error::new(
                "IMAGE",
                format!("al massimo {MAX_IMAGES} immagini per richiesta"),
            ));
        }
        let mut fields = json!({ "text": text, "literal": true });
        if let Some(step) = &ask.step {
            fields["step"] = json!(step);
        }
        if let Some(schema) = &ask.schema {
            fields["schema"] = schema.clone();
        }
        if !ask.images.is_empty() {
            fields["images"] = ask
                .images
                .iter()
                .map(Image::load)
                .collect::<Result<Value>>()?;
        }
        let mut answer = Answer::default();
        self.link
            .request("prompt", fields, self.link.options.timeout, &mut |event| {
                match event["type"].as_str() {
                    Some("text") => answer.text += event["delta"].as_str().unwrap_or_default(),
                    Some("tool_result" | "structured_retry") => answer.text.clear(),
                    Some("structured_output") => answer.value = Some(event["value"].clone()),
                    Some("usage_report") => {
                        answer.usage = serde_json::from_value(event["session"].clone()).ok();
                    }
                    _ => {}
                }
                if let Some(on_event) = &mut ask.on_event {
                    on_event(event);
                }
            })?;
        if ask.schema.is_some() && answer.value.is_none() {
            return Err(Error::new(
                "PROTOCOL",
                "Questa versione di Talos non sa rispondere con uno schema: aggiorna con talos update",
            ));
        }
        answer.text = answer.text.trim().to_owned();
        Ok(answer)
    }

    pub fn send(&self, text: &str) -> Result<()> {
        self.request("send", json!({ "text": text })).map(drop)
    }

    pub fn interrupt(&self) -> Result<()> {
        self.request("abort", json!({})).map(drop)
    }

    pub fn chat_id(&self) -> Result<String> {
        self.read("history", json!({}), "history", "sessionId")
    }

    pub fn history(&self) -> Result<Value> {
        self.result("history", json!({}), "history")
    }

    pub fn chats(&self, archived: bool) -> Result<Vec<ChatSummary>> {
        self.read(
            "sessions",
            json!({ "archived": archived }),
            "sessions",
            "sessions",
        )
    }

    pub fn archive(&self, chat: Option<&str>, archived: bool) -> Result<()> {
        let mut fields = json!({ "archived": archived });
        if let Some(chat) = chat {
            fields["sessionId"] = json!(chat);
        }
        self.result("archive", fields, "archived").map(drop)
    }

    pub fn rename(&self, name: &str) -> Result<()> {
        self.result("rename", json!({ "name": name }), "renamed")
            .map(drop)
    }

    pub fn commands(&self) -> Result<Vec<CommandSummary>> {
        self.read("commands", json!({}), "commands", "commands")
    }

    pub fn model(&self) -> Result<ModelState> {
        self.read("model", json!({}), "model_state", "state")
    }

    pub fn set_model(&self, model: Option<&str>, effort: Option<&str>) -> Result<ModelState> {
        let mut fields = json!({});
        for (name, value) in [("model", model), ("effort", effort)] {
            if let Some(value) = value {
                fields[name] = json!(value);
            }
        }
        self.read("model", fields, "model_state", "state")
    }

    pub fn rewind_points(&self) -> Result<Vec<RewindPoint>> {
        self.read("rewind", json!({}), "rewind_points", "points")
    }

    pub fn rewind(&self, point: &str, restore: RewindScope) -> Result<Vec<String>> {
        self.read(
            "rewind",
            json!({ "point": point, "restore": restore }),
            "rewound",
            "files",
        )
    }

    pub fn register(&self, map: Value) -> Result<()> {
        self.integration("integration", json!({ "action": "register", "map": map }))
            .map(drop)
    }

    pub fn start_run(&self, integration: &str) -> Result<String> {
        self.integration(
            "run",
            json!({ "action": "run_start", "integration": integration }),
        )
    }

    pub fn end_run(&self, integration: &str, run: &str, state: RunEnding) -> Result<()> {
        let fields =
            json!({ "action": "run_end", "integration": integration, "run": run, "state": state });
        self.integration("run", fields).map(drop)
    }

    pub fn report_step(
        &self,
        target: &StepTarget,
        state: StepState,
        step: Option<&str>,
        error: Option<&str>,
    ) -> Result<String> {
        let mut fields = json!(target);
        fields["action"] = json!("step");
        fields["state"] = json!(state);
        for (name, value) in [("step", step), ("error", error)] {
            if let Some(value) = value {
                fields[name] = json!(value);
            }
        }
        self.integration("step", fields)
    }

    pub fn request(&self, kind: &str, fields: Value) -> Result<Vec<Value>> {
        self.collect(kind, fields, self.link.options.timeout)
    }

    fn collect(&self, kind: &str, fields: Value, timeout: Duration) -> Result<Vec<Value>> {
        let mut received = Vec::new();
        self.link.request(kind, fields, timeout, &mut |event| {
            received.push(event.clone())
        })?;
        Ok(received)
    }

    fn result(&self, kind: &str, fields: Value, answer: &str) -> Result<Value> {
        self.request(kind, fields)?
            .into_iter()
            .find(|event| event["type"] == answer)
            .ok_or_else(incomplete)
    }

    fn read<T: DeserializeOwned>(
        &self,
        kind: &str,
        fields: Value,
        answer: &str,
        field: &str,
    ) -> Result<T> {
        let found = self.result(kind, fields, answer)?;
        serde_json::from_value(found[field].clone()).map_err(|_| incomplete())
    }

    fn integration(&self, result: &str, fields: Value) -> Result<String> {
        let found = self.result("integration", fields, "integration")?;
        found[result]["id"]
            .as_str()
            .map(Into::into)
            .ok_or_else(incomplete)
    }

    fn prepare(&self) -> Result<()> {
        let options = &self.link.options;
        let told = self.collect("capabilities", json!({}), options.start_timeout)?;
        let protocol = told
            .iter()
            .find(|event| event["type"] == "capabilities")
            .map_or(&Value::Null, |event| &event["protocol"]);
        let knows = |name: &&str| {
            protocol["requests"]
                .as_array()
                .is_some_and(|known| known.iter().any(|known| known == name))
        };
        if protocol["name"] != PROTOCOL || !NEEDED.iter().all(knows) {
            return Err(Error::new(
                "PROTOCOL",
                "Questa versione di Talos non parla con l'SDK: aggiorna con talos update",
            ));
        }
        if options.on_permission.is_some() {
            self.request("configure", json!({ "permissions": "interactive" }))?;
        }
        if options.on_tool.is_some() {
            self.request("tool_guard", json!({ "enabled": true }))?;
        }
        if !options.program_tools.is_empty() {
            let tools: Vec<Value> = options
                .program_tools
                .iter()
                .map(|tool| tool.offer())
                .collect();
            self.request("program_tools", json!({ "tools": tools }))?;
        }
        Ok(())
    }
}

impl Drop for Talos {
    fn drop(&mut self) {
        self.link.process.close();
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}
