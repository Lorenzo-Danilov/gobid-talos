use std::fmt;

use serde::{Deserialize, Serialize};

use crate::model::{Company, Factory, PERSON, Step, Target};

pub const MAX_REPEATS: u32 = 3;
const MAX_NOTE_CHARS: usize = 6000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub factory: String,
    pub workflow: String,
    pub step: String,
    pub state: State,
    pub visits: Vec<(String, u32)>,
    #[serde(default)]
    pub brief: String,
    #[serde(default)]
    pub notes: Vec<Note>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Note {
    pub from: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "is")]
pub enum State {
    Ready,
    Working { role: String },
    NeedsPerson { wait: Wait },
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "why", content = "about")]
pub enum Wait {
    Question(String),
    Approval(String),
    PersonStep,
    Repeated,
    Failed(String),
    Unclear,
    InChat,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Next(Target),
    Ask(String),
    Failed(String),
    Unclear,
    InChat,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MoveError {
    UnknownFactory,
    UnknownWorkflow,
    UnknownStep,
    NotAWayOn,
    WrongRole,
    NotReady,
    NotWorking,
    NotWaiting,
}

impl fmt::Display for MoveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let text = match self {
            Self::UnknownFactory => "no such factory",
            Self::UnknownWorkflow => "no such workflow",
            Self::UnknownStep => "no such step",
            Self::NotAWayOn => "the step does not lead there",
            Self::WrongRole => "this role does not do this step",
            Self::NotReady => "the task is not ready to start",
            Self::NotWorking => "nobody is working on the task",
            Self::NotWaiting => "the task waits for nobody",
        };
        f.write_str(text)
    }
}

impl std::error::Error for MoveError {}

impl Task {
    pub fn new(
        company: &Company,
        factory: &str,
        workflow: &str,
        id: &str,
        title: &str,
    ) -> Result<Self, MoveError> {
        let owner = company.factory(factory).ok_or(MoveError::UnknownFactory)?;
        let flow = owner.workflow(workflow).ok_or(MoveError::UnknownWorkflow)?;
        let first = flow.steps.first().ok_or(MoveError::UnknownStep)?;
        let task = Self {
            id: id.to_string(),
            title: title.to_string(),
            factory: factory.to_string(),
            workflow: workflow.to_string(),
            step: first.id.clone(),
            state: State::Ready,
            visits: Vec::new(),
            brief: String::new(),
            notes: Vec::new(),
        };
        Ok(task.enter(company, owner, first))
    }

    pub fn begin(&self, company: &Company, role: &str) -> Result<Self, MoveError> {
        let (_, step) = self.place(company)?;
        if self.state != State::Ready {
            return Err(MoveError::NotReady);
        }
        if role == PERSON || !step.by.iter().any(|who| who == role) {
            return Err(MoveError::WrongRole);
        }
        Ok(self.with(State::Working {
            role: role.to_string(),
        }))
    }

    pub fn finish(&self, company: &Company, outcome: Outcome) -> Result<Self, MoveError> {
        if !matches!(self.state, State::Working { .. }) {
            return Err(MoveError::NotWorking);
        }
        let wait = match outcome {
            Outcome::Next(to) => return self.go(company, &to),
            Outcome::Ask(question) => Wait::Question(question),
            Outcome::Failed(why) => Wait::Failed(why),
            Outcome::Unclear => Wait::Unclear,
            Outcome::InChat => Wait::InChat,
        };
        Ok(self.with(State::NeedsPerson { wait }))
    }

    pub fn doer<'a>(&self, company: &'a Company) -> Result<&'a str, MoveError> {
        let (_, step) = self.place(company)?;
        step.by
            .iter()
            .map(String::as_str)
            .find(|who| *who != PERSON)
            .ok_or(MoveError::WrongRole)
    }

    pub fn noted(&self, from: &str, text: &str) -> Self {
        let text: String = text.trim().chars().take(MAX_NOTE_CHARS).collect();
        if text.is_empty() {
            return self.clone();
        }
        let notes = self
            .notes
            .iter()
            .filter(|note| note.from != from)
            .cloned()
            .chain(std::iter::once(Note {
                from: from.to_string(),
                text,
            }))
            .collect();
        Self {
            notes,
            ..self.clone()
        }
    }

    pub fn resume(&self, company: &Company) -> Result<Self, MoveError> {
        let (_, step) = self.place(company)?;
        match &self.state {
            State::NeedsPerson {
                wait: Wait::PersonStep,
            } => Err(MoveError::NotAWayOn),
            State::NeedsPerson { wait } => {
                let visits = match wait {
                    Wait::Repeated => vec![(step.id.clone(), 1)],
                    _ => self.visits.clone(),
                };
                Ok(Self {
                    visits,
                    ..self.with(State::Ready)
                })
            }
            _ => Err(MoveError::NotWaiting),
        }
    }

    pub fn decide(&self, company: &Company, to: &Target) -> Result<Self, MoveError> {
        if !matches!(self.state, State::NeedsPerson { .. }) {
            return Err(MoveError::NotWaiting);
        }
        Self {
            visits: Vec::new(),
            ..self.clone()
        }
        .go(company, to)
    }

    fn go(&self, company: &Company, to: &Target) -> Result<Self, MoveError> {
        let (factory, step) = self.place(company)?;
        if !step.next.iter().any(|next| next.to == *to) {
            return Err(MoveError::NotAWayOn);
        }
        match to {
            Target::End => Ok(self.with(State::Done)),
            Target::Step(id) => {
                let flow = factory
                    .workflow(&self.workflow)
                    .ok_or(MoveError::UnknownWorkflow)?;
                Ok(self.enter(
                    company,
                    factory,
                    flow.step(id).ok_or(MoveError::UnknownStep)?,
                ))
            }
        }
    }

    fn enter(&self, company: &Company, factory: &Factory, step: &Step) -> Self {
        let count = self
            .visits
            .iter()
            .find(|(id, _)| *id == step.id)
            .map_or(0, |(_, count)| *count)
            + 1;
        let visits = self
            .visits
            .iter()
            .filter(|(id, _)| *id != step.id)
            .cloned()
            .chain(std::iter::once((step.id.clone(), count)))
            .collect();
        let gated = step.uses.iter().any(|id| {
            company
                .extension(factory, id)
                .is_some_and(|extension| extension.asks)
        });
        let alone = step.by.iter().any(|who| {
            company
                .role(factory, who)
                .is_some_and(|role| role.works_alone())
        });
        let wait = if step.by.iter().any(|who| who == PERSON) || step.by.is_empty() {
            Some(Wait::PersonStep)
        } else if gated || (!alone && step.asks.is_some()) {
            Some(Wait::Approval(step.asks.clone().unwrap_or_default()))
        } else if count > MAX_REPEATS {
            Some(Wait::Repeated)
        } else {
            None
        };
        Self {
            step: step.id.clone(),
            visits,
            state: wait.map_or(State::Ready, |wait| State::NeedsPerson { wait }),
            ..self.clone()
        }
    }

    pub(crate) fn place<'a>(
        &self,
        company: &'a Company,
    ) -> Result<(&'a Factory, &'a Step), MoveError> {
        let factory = company
            .factory(&self.factory)
            .ok_or(MoveError::UnknownFactory)?;
        let flow = factory
            .workflow(&self.workflow)
            .ok_or(MoveError::UnknownWorkflow)?;
        Ok((
            factory,
            flow.step(&self.step).ok_or(MoveError::UnknownStep)?,
        ))
    }

    fn with(&self, state: State) -> Self {
        Self {
            state,
            ..self.clone()
        }
    }
}
