use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::board::cards;
use crate::check::check;
use crate::files;
use crate::hire::{Hire, hire, hire_team, let_go};
use crate::line::may_start;
use crate::load::{LoadError, load};
use crate::market::market;
use crate::memory::{Shelf, forget, remember, suggest};
use crate::model::{Company, Target};
use crate::people::put_in_charge;
use crate::prompt::{answered, brief, prompt};
use crate::reply::{learned, read_reply};
use crate::starter::create_starter;
use crate::task::{Outcome, State, Task, Wait};

const PERSON_NOTE: &str = "The person";
const AT_ONCE: usize = 64;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case", tag = "op")]
enum Request {
    Open {
        path: PathBuf,
    },
    Starter {
        path: PathBuf,
    },
    View {
        path: PathBuf,
        tasks: Vec<Saved>,
    },
    Remember {
        path: PathBuf,
        text: String,
        #[serde(default)]
        shelf: Shelf,
    },
    Forget {
        path: PathBuf,
        text: String,
        #[serde(default)]
        shelf: Shelf,
    },
    Keep {
        path: PathBuf,
        text: String,
        #[serde(default)]
        shelf: Shelf,
    },
    Learn {
        path: PathBuf,
        reply: String,
    },
    Market,
    Hire {
        path: PathBuf,
        factory: String,
        agent: Hire,
    },
    HireTeam {
        path: PathBuf,
        team: String,
    },
    LetGo {
        path: PathBuf,
        factory: String,
        role: String,
    },
    Brief {
        path: PathBuf,
        #[serde(default)]
        factory: String,
        #[serde(default)]
        role: String,
    },
    Files {
        path: PathBuf,
        files: Vec<String>,
    },
    File {
        path: PathBuf,
        file: String,
    },
    InCharge {
        path: PathBuf,
        factory: String,
        name: String,
        #[serde(default)]
        title: String,
    },
    Due {
        path: PathBuf,
        tasks: Vec<Saved>,
        #[serde(default)]
        most: Option<usize>,
    },
    New {
        path: PathBuf,
        factory: String,
        workflow: String,
        id: String,
        title: String,
        #[serde(default)]
        brief: String,
    },
    Move {
        path: PathBuf,
        task: Saved,
        change: Change,
    },
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum Saved {
    Text(String),
    Task(Box<Task>),
}

impl Saved {
    fn open(self) -> Result<Task, String> {
        match self {
            Self::Text(saved) => serde_json::from_str(&saved).map_err(text),
            Self::Task(task) => Ok(*task),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case", tag = "do")]
enum Change {
    Start,
    Reply {
        text: String,
    },
    Fail {
        why: String,
    },
    AskedInChat,
    AnsweredInChat,
    Resume {
        #[serde(default)]
        note: String,
    },
    Decide {
        to: Target,
        #[serde(default)]
        note: String,
    },
}

pub fn serve(request: Value) -> Result<Value, String> {
    let request: Request = serde_json::from_value(request).map_err(text)?;
    match request {
        Request::Open { path } => match load(local(&path)?) {
            Ok(company) => Ok(json!({ "company": company, "problems": check(&company) })),
            Err(LoadError::NotFound) => Ok(json!({ "company": null, "problems": [] })),
            Err(error) => Err(text(error)),
        },
        Request::Starter { path } => {
            create_starter(&path).map(|folder| json!({ "folder": folder.display().to_string() }))
        }
        Request::View { path, tasks } => {
            let company = load(local(&path)?).map_err(text)?;
            Ok(json!({ "cards": cards(&company, &opened(tasks)?), "brain": company.brain }))
        }
        Request::Remember { path, text, shelf } => {
            remember(local(&path)?, shelf, &text)?;
            memory(&path)
        }
        Request::Forget { path, text, shelf } => {
            forget(local(&path)?, shelf, &text)?;
            memory(&path)
        }
        Request::Keep { path, text, shelf } => {
            remember(local(&path)?, shelf, &text)?;
            forget(&path, Shelf::Review, &text)?;
            memory(&path)
        }
        Request::Learn { path, reply } => {
            suggest(local(&path)?, &learned(&reply).1)?;
            memory(&path)
        }
        Request::Market => Ok(market()),
        Request::Hire {
            path,
            factory,
            agent,
        } => {
            let id = hire(local(&path)?, &factory, &agent)?;
            Ok(json!({ "company": load(&path).map_err(text)?, "role": id }))
        }
        Request::HireTeam { path, team } => {
            hire_team(local(&path)?, &team)?;
            Ok(json!({ "company": load(&path).map_err(text)? }))
        }
        Request::LetGo {
            path,
            factory,
            role,
        } => {
            let_go(local(&path)?, &factory, &role)?;
            Ok(json!({ "company": load(&path).map_err(text)? }))
        }
        Request::Brief {
            path,
            factory,
            role,
        } => briefed(&load(local(&path)?).map_err(text)?, &factory, &role),
        Request::Files { path, files } => files::shown(local(&path)?, &files),
        Request::File { path, file } => files::whole(local(&path)?, &file),
        Request::InCharge {
            path,
            factory,
            name,
            title,
        } => {
            put_in_charge(local(&path)?, &factory, &name, &title)?;
            Ok(json!({ "company": load(&path).map_err(text)? }))
        }
        Request::Due { path, tasks, most } => {
            let company = load(local(&path)?).map_err(text)?;
            let tasks = opened(tasks)?;
            let start: Vec<&str> = may_start(&company, &tasks, most.unwrap_or(AT_ONCE))
                .into_iter()
                .map(|task| task.id.as_str())
                .collect();
            Ok(json!({ "start": start }))
        }
        Request::New {
            path,
            factory,
            workflow,
            id,
            title,
            brief,
        } => {
            let company = load(local(&path)?).map_err(text)?;
            let task = Task::new(&company, &factory, &workflow, &id, title.trim()).map_err(text)?;
            Ok(shown(&Task {
                brief: brief.trim().to_string(),
                ..task
            }))
        }
        Request::Move { path, task, change } => {
            let company = load(local(&path)?).map_err(text)?;
            let (change, facts) = heard(change);
            let answer = moved(&company, &task.open()?, change)?;
            let trouble = suggest(&path, &facts).err();
            Ok(match trouble {
                Some(why) => joined(answer, "trouble", json!(why)),
                None => answer,
            })
        }
    }
}

fn heard(change: Change) -> (Change, Vec<String>) {
    match change {
        Change::Reply { text } => {
            let (text, facts) = learned(&text);
            (Change::Reply { text }, facts)
        }
        other => (other, Vec::new()),
    }
}

fn joined(answer: Value, key: &str, value: Value) -> Value {
    let mut all = answer.as_object().cloned().unwrap_or_default();
    all.insert(key.to_string(), value);
    Value::Object(all)
}

fn briefed(company: &Company, factory: &str, role: &str) -> Result<Value, String> {
    if role.is_empty() {
        return Ok(json!({ "prompt": brief(company, None), "model": company.main.model }));
    }
    let made = company.factory(factory).ok_or("no such factory")?;
    let known = company.role(made, role).ok_or("no such agent")?;
    Ok(json!({
        "prompt": brief(company, Some((made, known))),
        "model": known.model.as_ref().or(made.model.as_ref().filter(|_| known.harness.is_none())),
        "harness": known.harness,
    }))
}

fn moved(company: &Company, task: &Task, change: Change) -> Result<Value, String> {
    let next = match change {
        Change::Start => return started(company, task),
        Change::Resume { note } if is_question(task) => return told(company, task, &note),
        Change::Resume { note } => task.noted(PERSON_NOTE, &note).resume(company),
        Change::Decide { to, note } => task.noted(PERSON_NOTE, &note).decide(company, &to),
        Change::Fail { why } => awake(company, task).finish(company, Outcome::Failed(why)),
        Change::AskedInChat => task.finish(company, Outcome::InChat),
        Change::AnsweredInChat => task
            .resume(company)
            .and_then(|task| task.begin(company, task.doer(company)?)),
        Change::Reply { text: reply } => {
            let (_, step) = task.place(company).map_err(text)?;
            let (outcome, said) = read_reply(step, &reply);
            awake(company, task)
                .noted(&step.title, &said)
                .finish(company, outcome)
        }
    };
    next.map(|task| shown(&task)).map_err(text)
}

fn memory(path: &Path) -> Result<Value, String> {
    let company = load(path).map_err(text)?;
    Ok(json!({ "memory": company.memory, "brain": company.brain }))
}

fn shown(task: &Task) -> Value {
    json!({ "task": task, "saved": json!(task).to_string() })
}

fn opened(tasks: Vec<Saved>) -> Result<Vec<Task>, String> {
    tasks.into_iter().map(Saved::open).collect()
}

fn awake(company: &Company, task: &Task) -> Task {
    let talks_in_chat = matches!(
        &task.state,
        State::NeedsPerson {
            wait: Wait::Question(_) | Wait::Failed(_) | Wait::Unclear | Wait::InChat
        }
    );
    talks_in_chat
        .then(|| task.resume(company).ok())
        .flatten()
        .and_then(|ready| ready.begin(company, ready.doer(company).ok()?).ok())
        .unwrap_or_else(|| task.clone())
}

fn started(company: &Company, task: &Task) -> Result<Value, String> {
    let (factory, step) = task.place(company).map_err(text)?;
    let flow = factory.workflow(&task.workflow).ok_or("no such workflow")?;
    let id = task.doer(company).map_err(text)?;
    let role = company.role(factory, id).ok_or("no such role")?;
    let begun = task.begin(company, id).map_err(text)?;
    Ok(json!({
        "task": begun,
        "saved": json!(begun).to_string(),
        "prompt": prompt(company, factory, flow, step, role, task),
        "model": role.model.as_ref().or(factory.model.as_ref().filter(|_| role.harness.is_none())),
        "harness": role.harness,
    }))
}

fn told(company: &Company, task: &Task, note: &str) -> Result<Value, String> {
    if note.trim().is_empty() {
        return Err("the question needs an answer".to_string());
    }
    let (_, step) = task.place(company).map_err(text)?;
    let begun = task
        .resume(company)
        .and_then(|ready| ready.begin(company, ready.doer(company)?))
        .map_err(text)?;
    Ok(json!({
        "task": begun,
        "saved": json!(begun).to_string(),
        "say": answered(step, note),
    }))
}

fn is_question(task: &Task) -> bool {
    matches!(
        &task.state,
        State::NeedsPerson {
            wait: Wait::Question(_)
        }
    )
}

fn local(path: &Path) -> Result<&Path, String> {
    if path.is_absolute() && path.is_dir() {
        Ok(path)
    } else {
        Err("the project folder is not on this computer".to_string())
    }
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}
