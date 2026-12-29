use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::memory::Brain;
use crate::page::{Page, names, slug};

pub const PERSON: &str = "person";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Company {
    pub main: Factory,
    pub departments: Vec<Factory>,
    pub memory: Vec<String>,
    pub brain: Brain,
}

impl Company {
    pub fn factories(&self) -> impl Iterator<Item = &Factory> {
        std::iter::once(&self.main).chain(&self.departments)
    }

    pub fn factory(&self, id: &str) -> Option<&Factory> {
        self.factories().find(|factory| factory.id == id)
    }

    pub fn role<'a>(&'a self, factory: &'a Factory, id: &str) -> Option<&'a Role> {
        factory.role(id).or_else(|| self.main.role(id))
    }

    pub fn extension<'a>(&'a self, factory: &'a Factory, id: &str) -> Option<&'a Extension> {
        factory.extension(id).or_else(|| self.main.extension(id))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Factory {
    pub id: String,
    pub title: String,
    pub goal: String,
    pub model: Option<String>,
    pub people: Vec<Person>,
    pub words: BTreeMap<String, String>,
    pub roles: Vec<Role>,
    pub workflows: Vec<Workflow>,
    pub extensions: Vec<Extension>,
    #[serde(skip)]
    pub(crate) pages: Vec<(String, PageKind, Page)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Person {
    pub name: String,
    pub title: String,
    pub runs: bool,
}

impl Factory {
    pub fn role(&self, id: &str) -> Option<&Role> {
        self.roles.iter().find(|role| role.id == id)
    }

    pub fn workflow(&self, id: &str) -> Option<&Workflow> {
        self.workflows.iter().find(|workflow| workflow.id == id)
    }

    pub fn extension(&self, id: &str) -> Option<&Extension> {
        self.extensions.iter().find(|extension| extension.id == id)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PageKind {
    Role,
    Workflow,
    Extension,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Role {
    pub id: String,
    pub name: String,
    pub does: String,
    pub never: String,
    pub when: String,
    pub edits: bool,
    pub reviews: bool,
    pub hands_to: Vec<String>,
    pub reaches: Vec<String>,
    pub at_once: Option<u32>,
    pub model: Option<String>,
    pub harness: Option<String>,
    pub guide: String,
}

impl Role {
    pub(crate) fn from_page(id: &str, page: &Page) -> Self {
        Self {
            id: id.to_string(),
            name: page.text("name"),
            does: page.text("does"),
            never: page.text("never"),
            when: page.text("use"),
            edits: page.yes("edits"),
            reviews: page.yes("reviews"),
            hands_to: page.list("hands-to"),
            reaches: page.list("reaches"),
            at_once: page
                .fact("at-once")
                .and_then(|value| value.parse().ok())
                .filter(|count| *count > 0),
            model: page.fact("model").map(str::to_string),
            harness: page.fact("harness").map(str::to_string),
            guide: page.body.join("\n").trim().to_string(),
        }
    }

    pub fn works_alone(&self) -> bool {
        self.edits || self.reviews
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ExtensionKind {
    Service,
    Rule,
    Check,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Extension {
    pub id: String,
    pub name: String,
    pub does: String,
    pub kind: Option<ExtensionKind>,
    pub secrets: Vec<String>,
    pub asks: bool,
}

impl Extension {
    pub(crate) fn from_page(id: &str, page: &Page) -> Self {
        let kind = match page.fact("kind") {
            Some("service") => Some(ExtensionKind::Service),
            Some("rule") => Some(ExtensionKind::Rule),
            Some("check") => Some(ExtensionKind::Check),
            _ => None,
        };
        let secrets = page
            .fact("secrets")
            .map(|value| {
                value
                    .split(',')
                    .map(|name| name.trim().to_string())
                    .filter(|name| !name.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        Self {
            id: id.to_string(),
            name: page.text("name"),
            does: page.text("does"),
            kind,
            secrets,
            asks: page.yes("asks"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Workflow {
    pub id: String,
    pub name: String,
    pub does: String,
    pub starts: String,
    pub done: String,
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase", tag = "kind", content = "step")]
pub enum Target {
    Step(String),
    End,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Next {
    pub to: Target,
    pub when: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Step {
    pub id: String,
    pub title: String,
    pub by: Vec<String>,
    pub next: Vec<Next>,
    pub uses: Vec<String>,
    pub asks: Option<String>,
    pub reads_only: bool,
    pub guide: String,
}

impl Step {
    pub fn only_person(&self) -> bool {
        !self.by.is_empty() && self.by.iter().all(|who| who == PERSON)
    }
}

impl Workflow {
    pub(crate) fn from_page(id: &str, page: &Page) -> Self {
        let mut steps: Vec<Step> = Vec::new();
        for (line, visible) in page.marked_lines() {
            if let Some(title) = line.strip_prefix("## ").filter(|_| visible) {
                steps.push(Step::titled(title));
            } else if let Some(step) = steps.last_mut() {
                match step_fact(line).filter(|_| visible) {
                    Some((key, value)) => step.set(&key, value),
                    None => step.guide.extend([line, "\n"]),
                }
            }
        }
        for step in &mut steps {
            step.guide = step.guide.trim().to_string();
        }
        let following: Vec<Target> = steps
            .iter()
            .skip(1)
            .map(|step| Target::Step(step.id.clone()))
            .chain(std::iter::once(Target::End))
            .collect();
        for (step, to) in steps.iter_mut().zip(following) {
            if step.next.is_empty() {
                step.next.push(Next {
                    to,
                    when: String::new(),
                });
            }
        }
        Self {
            id: id.to_string(),
            name: page.text("name"),
            does: page.text("does"),
            starts: page.text("starts"),
            done: page.text("done"),
            steps,
        }
    }

    pub fn step(&self, id: &str) -> Option<&Step> {
        self.steps.iter().find(|step| step.id == id)
    }
}

fn step_fact(line: &str) -> Option<(String, &str)> {
    let (key, value) = line.strip_prefix("- ")?.split_once(':')?;
    let key = key.trim().to_lowercase();
    ["by", "next", "uses", "asks", "changes"]
        .contains(&key.as_str())
        .then_some((key, value.trim()))
}

impl Step {
    fn titled(title: &str) -> Self {
        let plain = title.trim();
        let rest = plain.trim_start_matches(|c: char| c.is_ascii_digit());
        let title = if rest.len() < plain.len() && rest.starts_with(['.', ')']) {
            rest[1..].trim()
        } else {
            plain
        };
        Self {
            id: slug(plain),
            title: title.to_string(),
            by: Vec::new(),
            next: Vec::new(),
            uses: Vec::new(),
            asks: None,
            reads_only: false,
            guide: String::new(),
        }
    }

    fn set(&mut self, key: &str, value: &str) {
        match key {
            "by" => self.by.extend(names(value)),
            "uses" => self.uses.extend(names(value)),
            "asks" => self.asks = Some(value.to_string()),
            "changes" => self.reads_only = value.eq_ignore_ascii_case("nothing"),
            _ => {
                let (to, when) = value.split_once(',').unwrap_or((value, ""));
                let to = match slug(to) {
                    end if end == "end" => Target::End,
                    step => Target::Step(step),
                };
                self.next.push(Next {
                    to,
                    when: when.trim().to_string(),
                });
            }
        }
    }
}
