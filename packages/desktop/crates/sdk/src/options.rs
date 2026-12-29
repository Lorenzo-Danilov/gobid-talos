use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::PathBuf;
use std::time::Duration;

use serde_json::{Value, json};

use crate::error::{Error, Result};

type OnEvent = Box<dyn Fn(&Value) + Send + Sync>;
type OnPermission = Box<dyn Fn(&str, &str) -> Permission + Send + Sync>;
type OnTool = Box<dyn Fn(&str, &Value) -> ToolAnswer + Send + Sync>;
type OnQuestion = Box<dyn Fn(&Question) -> Option<String> + Send + Sync>;
type Run = Box<dyn Fn(&Value) -> std::result::Result<Value, String> + Send + Sync>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Permission {
    Allow,
    Deny,
    DenyBecause(String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum ToolAnswer {
    Allow,
    Change(Value),
    Deny(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Question {
    pub text: String,
    pub options: Vec<String>,
}

pub struct ProgramTool {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    pub run: Run,
}

impl ProgramTool {
    pub(crate) fn offer(&self) -> Value {
        json!({ "name": self.name, "description": self.description, "inputSchema": self.input_schema })
    }
}

pub struct Options {
    pub command: Vec<String>,
    pub cwd: Option<PathBuf>,
    pub env: BTreeMap<String, Option<String>>,
    pub automation_flow: Option<String>,
    pub model: Option<String>,
    pub fallback_model: Option<String>,
    pub effort: Option<String>,
    pub agent: Option<String>,
    pub instructions: Option<String>,
    pub tools: Option<Vec<String>>,
    pub exclude_tools: Vec<String>,
    pub add_dirs: Vec<PathBuf>,
    pub skills: Vec<PathBuf>,
    pub plugins: Vec<PathBuf>,
    pub resume: Option<String>,
    pub continue_last: bool,
    pub fork: bool,
    pub agents: bool,
    pub max_cost_usd: Option<f64>,
    pub max_turns: Option<u32>,
    pub timeout: Duration,
    pub start_timeout: Duration,
    pub on_event: Option<OnEvent>,
    pub on_permission: Option<OnPermission>,
    pub on_tool: Option<OnTool>,
    pub on_question: Option<OnQuestion>,
    pub program_tools: Vec<ProgramTool>,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            command: Vec::new(),
            cwd: None,
            env: BTreeMap::new(),
            automation_flow: None,
            model: None,
            fallback_model: None,
            effort: None,
            agent: None,
            instructions: None,
            tools: None,
            exclude_tools: Vec::new(),
            add_dirs: Vec::new(),
            skills: Vec::new(),
            plugins: Vec::new(),
            resume: None,
            continue_last: false,
            fork: false,
            agents: false,
            max_cost_usd: None,
            max_turns: None,
            timeout: Duration::from_secs(900),
            start_timeout: Duration::from_secs(60),
            on_event: None,
            on_permission: None,
            on_tool: None,
            on_question: None,
            program_tools: Vec::new(),
        }
    }
}

impl Options {
    pub(crate) fn arguments(&self) -> Result<Vec<OsString>> {
        if self.resume.is_some() && self.continue_last {
            return Err(Error::new("OPTIONS", "scegli tra resume e continue_last"));
        }
        if self.fork && self.resume.is_none() && !self.continue_last {
            return Err(Error::new(
                "OPTIONS",
                "fork copia una chat: aggiungi resume o continue_last",
            ));
        }
        let mut list: Vec<OsString> = vec!["--rpc".into()];
        let mut pair = |flag: &str, value: Option<OsString>| {
            if let Some(value) = value {
                list.push(flag.into());
                list.push(value);
            }
        };
        let text = |value: &Option<String>| value.as_ref().map(OsString::from);
        pair("--cwd", self.cwd.as_ref().map(OsString::from));
        pair("--model", text(&self.model));
        pair("--effort", text(&self.effort));
        pair(
            "--tools",
            self.tools.as_ref().map(|names| names.join(",").into()),
        );
        pair(
            "--exclude-tools",
            (!self.exclude_tools.is_empty()).then(|| self.exclude_tools.join(",").into()),
        );
        for path in &self.add_dirs {
            pair("--add-dir", Some(path.into()));
        }
        pair("--agent", text(&self.agent));
        pair("--fallback-model", text(&self.fallback_model));
        pair("--session-id", text(&self.resume));
        pair(
            "--max-cost",
            self.max_cost_usd.map(|cost| cost.to_string().into()),
        );
        pair(
            "--max-turns",
            self.max_turns.map(|turns| turns.to_string().into()),
        );
        pair("--append-system-prompt", text(&self.instructions));
        for path in &self.skills {
            pair("--skill", Some(path.into()));
        }
        for path in &self.plugins {
            pair("--plugin-dir", Some(path.into()));
        }
        if self.continue_last {
            list.push("--continue".into());
        }
        if self.fork {
            list.push("--fork".into());
        }
        Ok(list)
    }

    pub(crate) fn environment(&self) -> BTreeMap<String, Option<String>> {
        let mut env = self.env.clone();
        let mut set = |name: &str, value: &str| env.insert(name.into(), Some(value.into()));
        if let Some(flow) = &self.automation_flow {
            set("TALOS_AUTOMATION_FLOW", flow);
        }
        if self.agents {
            set("TALOS_RPC_AGENTS", "1");
            set("TALOS_BACKGROUND_AGENTS", "0");
        }
        env
    }
}
