use std::collections::HashSet;

use serde::Serialize;

use crate::model::{Company, Factory, PERSON, PageKind, Step, Target};
use crate::page::Page;

const MAX_FACT: usize = 300;
const MAX_STEPS: usize = 50;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Problem {
    pub factory: String,
    pub page: String,
    pub kind: ProblemKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case", tag = "code", content = "about")]
pub enum ProblemKind {
    NoHeader,
    MissingFact(String),
    UnknownFact(String),
    RepeatedFact(String),
    LongFact(String),
    BadValue(String),
    SecretNotAName,
    NoSteps,
    TooManySteps,
    RepeatedStep(String),
    NobodyDoes(String),
    UnknownRole(String),
    UnknownStep(String),
    UnknownExtension(String),
    OutOfReach { role: String, extension: String },
    MustAsk { step: String, extension: String },
    NeverEnds,
    SharedRoleName,
}

pub fn check(company: &Company) -> Vec<Problem> {
    let mut problems = Vec::new();
    let mut roles = HashSet::new();
    for factory in company.factories() {
        let mut add = |page: &str, kind| {
            problems.push(Problem {
                factory: factory.id.clone(),
                page: page.to_string(),
                kind,
            })
        };
        for (id, kind, page) in &factory.pages {
            header(page, *kind)
                .into_iter()
                .for_each(|problem| add(id, problem));
        }
        for role in &factory.roles {
            if !roles.insert(role.id.as_str()) {
                add(&role.id, ProblemKind::SharedRoleName);
            }
            for other in role
                .hands_to
                .iter()
                .filter(|other| company.role(factory, other).is_none())
            {
                add(&role.id, ProblemKind::UnknownRole(other.clone()));
            }
            for extension in role
                .reaches
                .iter()
                .filter(|id| company.extension(factory, id).is_none())
            {
                add(&role.id, ProblemKind::UnknownExtension(extension.clone()));
            }
        }
        for extension in &factory.extensions {
            if extension.secrets.iter().any(|name| !is_secret_name(name)) {
                add(&extension.id, ProblemKind::SecretNotAName);
            }
        }
        for workflow in &factory.workflows {
            steps(company, factory, &workflow.steps)
                .into_iter()
                .for_each(|problem| add(&workflow.id, problem));
        }
    }
    problems
}

fn header(page: &Page, kind: PageKind) -> Vec<ProblemKind> {
    if !page.has_header {
        return vec![ProblemKind::NoHeader];
    }
    let (needed, allowed): (&[&str], &[&str]) = match kind {
        PageKind::Role => (
            &["name", "does"],
            &[
                "name", "does", "never", "use", "edits", "reviews", "hands-to", "reaches",
                "at-once", "model", "harness",
            ],
        ),
        PageKind::Workflow => (&["name", "does"], &["name", "does", "starts", "done"]),
        PageKind::Extension => (
            &["name", "does", "kind"],
            &["name", "does", "kind", "secrets", "asks"],
        ),
    };
    let mut problems: Vec<ProblemKind> = needed
        .iter()
        .filter(|key| page.fact(key).is_none())
        .map(|key| ProblemKind::MissingFact(key.to_string()))
        .collect();
    let mut seen = HashSet::new();
    for (key, value) in &page.facts {
        if !seen.insert(key) {
            problems.push(ProblemKind::RepeatedFact(key.clone()));
        }
        if !allowed.contains(&key.as_str()) && !key.starts_with("x-") {
            problems.push(ProblemKind::UnknownFact(key.clone()));
        }
        if value.chars().count() > MAX_FACT {
            problems.push(ProblemKind::LongFact(key.clone()));
        }
        let valid = match key.as_str() {
            "edits" | "reviews" | "asks" => {
                value.is_empty() || ["yes", "no"].contains(&value.to_lowercase().as_str())
            }
            "kind" => value.is_empty() || ["service", "rule", "check"].contains(&value.as_str()),
            "at-once" => value.is_empty() || value.parse::<u32>().is_ok_and(|count| count > 0),
            _ => true,
        };
        if !valid {
            problems.push(ProblemKind::BadValue(key.clone()));
        }
    }
    problems
}

fn steps(company: &Company, factory: &Factory, steps: &[Step]) -> Vec<ProblemKind> {
    if steps.is_empty() {
        return vec![ProblemKind::NoSteps];
    }
    let mut problems = Vec::new();
    if steps.len() > MAX_STEPS {
        problems.push(ProblemKind::TooManySteps);
    }
    let mut ids = HashSet::new();
    for step in steps {
        if !ids.insert(step.id.as_str()) {
            problems.push(ProblemKind::RepeatedStep(step.id.clone()));
        }
    }
    for step in steps {
        if step.by.is_empty() {
            problems.push(ProblemKind::NobodyDoes(step.id.clone()));
        }
        let mut team = Vec::new();
        for who in step.by.iter().filter(|who| *who != PERSON) {
            match company.role(factory, who) {
                Some(role) => team.push(role),
                None => problems.push(ProblemKind::UnknownRole(who.clone())),
            }
        }
        for next in &step.next {
            if let Target::Step(to) = &next.to
                && !ids.contains(to.as_str())
            {
                problems.push(ProblemKind::UnknownStep(to.clone()));
            }
        }
        for id in &step.uses {
            let Some(extension) = company.extension(factory, id) else {
                problems.push(ProblemKind::UnknownExtension(id.clone()));
                continue;
            };
            for role in team.iter().filter(|role| !role.reaches.contains(id)) {
                problems.push(ProblemKind::OutOfReach {
                    role: role.id.clone(),
                    extension: id.clone(),
                });
            }
            if extension.asks && step.asks.is_none() && !step.only_person() {
                problems.push(ProblemKind::MustAsk {
                    step: step.id.clone(),
                    extension: id.clone(),
                });
            }
        }
    }
    if !reaches_end(steps) {
        problems.push(ProblemKind::NeverEnds);
    }
    problems
}

fn reaches_end(steps: &[Step]) -> bool {
    let mut waiting = vec![0];
    let mut seen = HashSet::from([0]);
    while let Some(at) = waiting.pop() {
        for next in &steps[at].next {
            match &next.to {
                Target::End => return true,
                Target::Step(to) => {
                    if let Some(at) = steps.iter().position(|step| step.id == *to)
                        && seen.insert(at)
                    {
                        waiting.push(at);
                    }
                }
            }
        }
    }
    false
}

fn is_secret_name(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_uppercase())
        && name
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}
