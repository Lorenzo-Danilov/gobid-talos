use std::collections::HashMap;

use crate::model::Company;
use crate::task::{State, Task};

pub fn may_start<'a>(company: &Company, tasks: &'a [Task], most: usize) -> Vec<&'a Task> {
    let working = tasks
        .iter()
        .filter(|task| matches!(task.state, State::Working { .. }))
        .count();
    let mut busy: HashMap<(&str, &str), u32> = HashMap::new();
    for task in tasks {
        if let State::Working { role } = &task.state {
            *busy.entry((&task.factory, role)).or_default() += 1;
        }
    }
    tasks
        .iter()
        .filter(|task| task.state == State::Ready)
        .filter(|task| {
            let Some((role, most)) = room(company, task) else {
                return false;
            };
            let count = busy.entry((&task.factory, role)).or_default();
            let free = *count < most;
            *count += u32::from(free);
            free
        })
        .take(most.saturating_sub(working))
        .collect()
}

fn room<'a>(company: &'a Company, task: &Task) -> Option<(&'a str, u32)> {
    let id = task.doer(company).ok()?;
    let (factory, _) = task.place(company).ok()?;
    let role = company.role(factory, id)?;
    Some((id, role.at_once.unwrap_or(1)))
}
