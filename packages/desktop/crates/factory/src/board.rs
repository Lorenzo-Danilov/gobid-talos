use serde::Serialize;

use crate::model::{Company, PERSON};
use crate::task::{State, Task};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Lane {
    Todo,
    Working,
    Checking,
    NeedsPerson,
    Done,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Card {
    pub id: String,
    pub title: String,
    pub factory: String,
    pub workflow: String,
    pub step: String,
    pub role: Option<String>,
    pub lane: Lane,
    pub at: usize,
    pub of: usize,
}

pub fn cards(company: &Company, tasks: &[Task]) -> Vec<Card> {
    tasks.iter().map(|task| card(company, task)).collect()
}

fn card(company: &Company, task: &Task) -> Card {
    let factory = company.factory(&task.factory);
    let flow = factory.and_then(|factory| factory.workflow(&task.workflow));
    let step = flow.and_then(|flow| flow.step(&task.step));
    let role = match &task.state {
        State::Working { role } => Some(role.clone()),
        _ => step.and_then(|step| step.by.iter().find(|who| *who != PERSON).cloned()),
    };
    let reviews = factory
        .zip(role.as_ref())
        .and_then(|(factory, role)| company.role(factory, role))
        .is_some_and(|role| role.reviews);
    let lane = match &task.state {
        State::Ready => Lane::Todo,
        State::Working { .. } if reviews => Lane::Checking,
        State::Working { .. } => Lane::Working,
        State::NeedsPerson { .. } => Lane::NeedsPerson,
        State::Done => Lane::Done,
    };
    let of = flow.map_or(0, |flow| flow.steps.len());
    let place = flow
        .and_then(|flow| flow.steps.iter().position(|step| step.id == task.step))
        .unwrap_or(0);
    Card {
        id: task.id.clone(),
        title: task.title.clone(),
        factory: task.factory.clone(),
        workflow: flow.map_or_else(|| task.workflow.clone(), |flow| flow.name.clone()),
        step: step.map_or_else(|| task.step.clone(), |step| step.title.clone()),
        role,
        lane,
        at: if lane == Lane::Done { of } else { place },
        of,
    }
}
