use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::memory::{Shelf, brain};
use crate::model::{Company, Extension, Factory, PageKind, Role, Workflow};
use crate::page::Page;
use crate::people::{people, words};

const FOLDERS: [&str; 2] = ["factory", ".factory"];
const MAX_PAGE_BYTES: u64 = 1024 * 1024;

#[derive(Debug)]
pub enum LoadError {
    NotFound,
    Unreadable(PathBuf),
    TooLarge(PathBuf),
    BadJson(PathBuf),
    UnknownVersion(PathBuf),
}

impl fmt::Display for LoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound => write!(f, "no factory in this project"),
            Self::Unreadable(path) => write!(f, "cannot read {}", path.display()),
            Self::TooLarge(path) => write!(f, "too large: {}", path.display()),
            Self::BadJson(path) => write!(f, "not valid JSON: {}", path.display()),
            Self::UnknownVersion(path) => write!(f, "unknown factory version: {}", path.display()),
        }
    }
}

impl std::error::Error for LoadError {}

pub fn load(project: &Path) -> Result<Company, LoadError> {
    let (folder, settings) = found(project)?;
    let main = factory(&folder, "main", &settings)?;
    let mut departments = Vec::new();
    for (id, path) in entries(&folder.join("departments"), true)? {
        let settings = settings_of(&path)?
            .ok_or_else(|| LoadError::UnknownVersion(path.join("factory.json")))?;
        departments.push(factory(&path, &id, &settings)?);
    }
    let brain = brain(&folder)?;
    Ok(Company {
        main,
        departments,
        memory: brain.get(&Shelf::Learnings).cloned().unwrap_or_default(),
        brain,
    })
}

pub(crate) fn folder_of(project: &Path) -> Result<PathBuf, LoadError> {
    found(project).map(|(folder, _)| folder)
}

fn found(project: &Path) -> Result<(PathBuf, Value), LoadError> {
    for folder in FOLDERS.map(|name| project.join(name)) {
        if let Some(settings) = settings_of(&folder)? {
            return Ok((folder, settings));
        }
    }
    Err(LoadError::NotFound)
}

pub(crate) fn factory_folder(project: &Path, id: &str) -> Result<PathBuf, LoadError> {
    let folder = folder_of(project)?;
    if id == "main" {
        return Ok(folder);
    }
    entries(&folder.join("departments"), true)?
        .into_iter()
        .find_map(|(found, path)| (found == id).then_some(path))
        .ok_or(LoadError::NotFound)
}

pub(crate) fn settings_of(folder: &Path) -> Result<Option<Value>, LoadError> {
    let path = folder.join("factory.json");
    if !path.is_file() {
        return Ok(None);
    }
    let settings: Value =
        serde_json::from_str(&read(&path)?).map_err(|_| LoadError::BadJson(path.clone()))?;
    match settings.get("openfactory") {
        None => Ok(None),
        Some(version) if version.as_u64() == Some(1) => Ok(Some(settings)),
        Some(_) => Err(LoadError::UnknownVersion(path)),
    }
}

fn factory(folder: &Path, id: &str, settings: &Value) -> Result<Factory, LoadError> {
    let text = |key: &str| {
        settings
            .get(key)
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    let roles = pages(&folder.join("roles"))?;
    let workflows = pages(&folder.join("workflows"))?;
    let extensions = pages(&folder.join("extensions"))?;
    let kinds = [
        (PageKind::Role, &roles),
        (PageKind::Workflow, &workflows),
        (PageKind::Extension, &extensions),
    ];
    Ok(Factory {
        id: id.to_string(),
        title: text("title")
            .or_else(|| text("name"))
            .unwrap_or_else(|| id.to_string()),
        goal: text("goal").unwrap_or_default(),
        model: text("model"),
        people: people(settings),
        words: words(settings),
        roles: roles
            .iter()
            .map(|(id, page)| Role::from_page(id, page))
            .collect(),
        workflows: workflows
            .iter()
            .map(|(id, page)| Workflow::from_page(id, page))
            .collect(),
        extensions: extensions
            .iter()
            .map(|(id, page)| Extension::from_page(id, page))
            .collect(),
        pages: kinds
            .into_iter()
            .flat_map(|(kind, pages)| {
                pages
                    .iter()
                    .map(move |(id, page)| (id.clone(), kind, page.clone()))
            })
            .collect(),
    })
}

fn pages(folder: &Path) -> Result<Vec<(String, Page)>, LoadError> {
    entries(folder, false)?
        .into_iter()
        .map(|(id, path)| Ok((id, Page::parse(&read(&path)?))))
        .collect()
}

fn entries(folder: &Path, folders: bool) -> Result<Vec<(String, PathBuf)>, LoadError> {
    if !folder.is_dir() {
        return Ok(Vec::new());
    }
    let unreadable = |_| LoadError::Unreadable(folder.to_path_buf());
    let mut found = Vec::new();
    for entry in fs::read_dir(folder).map_err(unreadable)? {
        let entry = entry.map_err(unreadable)?;
        let kind = entry.file_type().map_err(unreadable)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let id = if folders && kind.is_dir() {
            Some(name.as_str())
        } else if !folders && kind.is_file() {
            name.strip_suffix(".md")
        } else {
            None
        };
        if let Some(id) = id.filter(|id| !id.is_empty() && !id.starts_with('.')) {
            found.push((id.to_lowercase(), entry.path()));
        }
    }
    found.sort();
    Ok(found)
}

pub(crate) fn read(path: &Path) -> Result<String, LoadError> {
    let unreadable = |_| LoadError::Unreadable(path.to_path_buf());
    if fs::metadata(path).map_err(unreadable)?.len() > MAX_PAGE_BYTES {
        return Err(LoadError::TooLarge(path.to_path_buf()));
    }
    fs::read_to_string(path).map_err(unreadable)
}
