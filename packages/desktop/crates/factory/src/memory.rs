use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::load::{LoadError, folder_of, read};

const MAX_LINE: usize = 300;
const MAX_LINES: usize = 60;

#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(rename_all = "snake_case")]
pub enum Shelf {
    Business,
    Customers,
    Voice,
    #[default]
    Learnings,
    Review,
}

pub type Brain = BTreeMap<Shelf, Vec<String>>;

impl Shelf {
    pub const ALL: [Self; 5] = [
        Self::Business,
        Self::Customers,
        Self::Voice,
        Self::Learnings,
        Self::Review,
    ];

    fn page(self) -> &'static str {
        match self {
            Self::Business => "brain/business.md",
            Self::Customers => "brain/customers.md",
            Self::Voice => "brain/voice.md",
            Self::Learnings => "memory.md",
            Self::Review => "brain/review.md",
        }
    }
}

pub fn brain(folder: &Path) -> Result<Brain, LoadError> {
    Shelf::ALL
        .into_iter()
        .map(|shelf| Ok((shelf, recall(folder, shelf)?)))
        .collect()
}

pub fn recall(folder: &Path, shelf: Shelf) -> Result<Vec<String>, LoadError> {
    Ok(page(folder, shelf)?
        .lines()
        .filter_map(fact)
        .map(str::to_string)
        .collect())
}

pub fn remember(project: &Path, shelf: Shelf, text: &str) -> Result<(), String> {
    let line = one_line(text);
    if line.is_empty() {
        return Err("there is nothing to remember".to_string());
    }
    if line.chars().count() > MAX_LINE {
        return Err(format!("too long: at most {MAX_LINE} characters"));
    }
    let folder = folder_of(project).map_err(|error| error.to_string())?;
    let known = recall(&folder, shelf).map_err(|error| error.to_string())?;
    if known.contains(&line) {
        return Ok(());
    }
    if known.len() >= MAX_LINES {
        return Err(format!("this page is full: at most {MAX_LINES} lines"));
    }
    let page = page(&folder, shelf).map_err(|error| error.to_string())?;
    let gap = if page.is_empty() || page.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    put(&folder, shelf, &format!("{page}{gap}- {line}\n"))
}

pub fn forget(project: &Path, shelf: Shelf, text: &str) -> Result<(), String> {
    let folder = folder_of(project).map_err(|error| error.to_string())?;
    let page = page(&folder, shelf).map_err(|error| error.to_string())?;
    let Some(at) = page.lines().position(|line| fact(line) == Some(text)) else {
        return Ok(());
    };
    let kept: String = page
        .lines()
        .enumerate()
        .filter(|(index, _)| *index != at)
        .map(|(_, line)| format!("{line}\n"))
        .collect();
    put(&folder, shelf, &kept)
}

pub fn suggest(project: &Path, facts: &[String]) -> Result<(), String> {
    let folder = folder_of(project).map_err(|error| error.to_string())?;
    let known = brain(&folder).map_err(|error| error.to_string())?;
    facts
        .iter()
        .map(|text| one_line(text))
        .filter(|line| !known.values().any(|lines| lines.contains(line)))
        .try_for_each(|line| remember(project, Shelf::Review, &line))
}

pub(crate) fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn fact(line: &str) -> Option<&str> {
    line.strip_prefix("- ")
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

fn place(folder: &Path, shelf: Shelf) -> Result<PathBuf, LoadError> {
    let path = folder.join(shelf.page());
    let parent = path.parent().unwrap_or(folder);
    match fs::symlink_metadata(parent) {
        Ok(found) if !found.is_dir() => Err(LoadError::Unreadable(parent.to_path_buf())),
        _ => Ok(path),
    }
}

fn page(folder: &Path, shelf: Shelf) -> Result<String, LoadError> {
    let path = place(folder, shelf)?;
    match fs::symlink_metadata(&path) {
        Ok(found) if found.is_file() => read(&path),
        Ok(_) => Err(LoadError::Unreadable(path)),
        Err(_) => Ok(String::new()),
    }
}

fn put(folder: &Path, shelf: Shelf, text: &str) -> Result<(), String> {
    let path = place(folder, shelf).map_err(|error| error.to_string())?;
    let failed = |error| format!("cannot write {}: {error}", shelf.page());
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(failed)?;
    }
    fs::write(&path, text).map_err(failed)
}
