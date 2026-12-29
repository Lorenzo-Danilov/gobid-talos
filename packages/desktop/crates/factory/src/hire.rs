use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::load::{factory_folder, folder_of, load};
use crate::market;
use crate::memory::one_line;
use crate::model::{Company, Factory};
use crate::page::slug;
use crate::starter::put;

const MAX_FACT: usize = 300;
const MAX_GUIDE: usize = 8_000;
const RESERVED: [&str; 4] = ["con", "nul", "aux", "prn"];

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Hire {
    pub name: String,
    pub does: String,
    #[serde(default)]
    pub never: String,
    #[serde(default)]
    pub guide: String,
    #[serde(default)]
    pub harness: String,
    #[serde(default)]
    pub edits: bool,
}

pub fn hire(project: &Path, factory: &str, asked: &Hire) -> Result<String, String> {
    let (name, does) = (fact(&asked.name)?, fact(&asked.does)?);
    let id = slug(&name);
    if id.is_empty() || does.is_empty() {
        return Err("an agent needs a name and something to do".to_string());
    }
    if RESERVED.contains(&id.as_str()) {
        return Err(format!("choose another name: {name}"));
    }
    let company = load(project).map_err(|error| error.to_string())?;
    if company.factories().any(|made| made.role(&id).is_some()) {
        return Err(format!("{name} already works here"));
    }
    if asked.guide.chars().count() > MAX_GUIDE {
        return Err(format!("too long: at most {MAX_GUIDE} characters"));
    }
    let harness = fact(&asked.harness)?;
    if harness.contains(|c: char| !c.is_ascii_alphanumeric() && c != '-') {
        return Err(format!("not a tool: {harness}"));
    }
    let folder = factory_folder(project, factory).map_err(|error| error.to_string())?;
    let facts = [
        ("name", name),
        ("does", does),
        ("never", fact(&asked.never)?),
        ("edits", if asked.edits { "yes" } else { "no" }.to_string()),
        ("harness", harness),
    ];
    let header: String = facts
        .iter()
        .filter(|(_, value)| !value.is_empty())
        .map(|(key, value)| format!("{key}: {value}\n"))
        .collect();
    let page = roles(&folder)?.join(format!("{id}.md"));
    put(
        &page,
        &format!("---\n{header}---\n{}\n", asked.guide.trim()),
    )
    .map_err(|error| format!("cannot write {id}.md: {error}"))?;
    Ok(id)
}

pub fn let_go(project: &Path, factory: &str, role: &str) -> Result<(), String> {
    let company = load(project).map_err(|error| error.to_string())?;
    let made = company.factory(factory).ok_or("no such factory")?;
    let known = made.role(role).ok_or("no such agent")?;
    if let Some(needed) = needed_by(&company, made, role) {
        return Err(format!("{} is still needed by “{needed}”", known.name));
    }
    let folder = factory_folder(project, factory).map_err(|error| error.to_string())?;
    let page = fs::read_dir(roles(&folder)?)
        .map_err(|error| error.to_string())?
        .flatten()
        .map(|entry| entry.path())
        .find(|path| {
            path.extension().is_some_and(|kind| kind == "md")
                && path
                    .file_stem()
                    .is_some_and(|stem| stem.to_string_lossy().to_lowercase() == role)
        })
        .ok_or("no such agent")?;
    let archive = plain_folder(&folder, "archive")?;
    fs::create_dir_all(&archive).map_err(|error| error.to_string())?;
    let free = (1..)
        .map(|n| match n {
            1 => archive.join(format!("{role}.md")),
            n => archive.join(format!("{role}-{n}.md")),
        })
        .find(|path| fs::symlink_metadata(path).is_err())
        .ok_or("the archive is full")?;
    fs::rename(&page, &free).map_err(|error| format!("cannot archive {role}.md: {error}"))
}

pub fn hire_team(project: &Path, id: &str) -> Result<(), String> {
    let pages = market::team(id).ok_or("no such team")?;
    let company = load(project).map_err(|error| error.to_string())?;
    let taken = pages.iter().find_map(|(name, _)| {
        let role = name.strip_prefix("roles/")?.strip_suffix(".md")?;
        company
            .factories()
            .find_map(|made| made.role(role))
            .map(|role| role.name.clone())
    });
    if let Some(name) = taken {
        return Err(format!("{name} already works here"));
    }
    let root = folder_of(project).map_err(|error| error.to_string())?;
    let folder = plain_folder(&root, "departments")?.join(id);
    if fs::symlink_metadata(&folder).is_ok() {
        return Err("this team is already here".to_string());
    }
    for (name, text) in pages {
        put(&folder.join(name), text).map_err(|error| format!("cannot write {name}: {error}"))?;
    }
    Ok(())
}

fn needed_by(company: &Company, home: &Factory, role: &str) -> Option<String> {
    company
        .factories()
        .filter(|made| made.id == home.id || (home.id == "main" && made.role(role).is_none()))
        .flat_map(|made| &made.workflows)
        .find(|flow| {
            flow.steps
                .iter()
                .any(|step| step.by.iter().any(|by| by == role))
        })
        .map(|flow| flow.name.clone())
        .or_else(|| {
            home.roles
                .iter()
                .find(|other| other.id != role && other.hands_to.iter().any(|to| to == role))
                .map(|other| other.name.clone())
        })
}

fn roles(folder: &Path) -> Result<PathBuf, String> {
    plain_folder(folder, "roles")
}

fn plain_folder(folder: &Path, name: &str) -> Result<PathBuf, String> {
    let path = folder.join(name);
    match fs::symlink_metadata(&path) {
        Ok(found) if !found.is_dir() => Err(format!("not a plain folder: {name}")),
        _ => Ok(path),
    }
}

fn fact(text: &str) -> Result<String, String> {
    let line = one_line(text);
    if line.chars().count() > MAX_FACT {
        return Err(format!("too long: at most {MAX_FACT} characters"));
    }
    Ok(line)
}
