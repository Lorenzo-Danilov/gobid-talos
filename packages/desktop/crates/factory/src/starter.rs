use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

macro_rules! pages {
    ($($name:literal),* $(,)?) => {
        &[$(($name, include_str!(concat!("../starter/", $name)))),*]
    };
}

const PAGES: &[(&str, &str)] = pages![
    "departments/back-office/factory.json",
    "departments/back-office/roles/audit.md",
    "departments/back-office/roles/numbers.md",
    "departments/back-office/roles/papers.md",
    "departments/back-office/workflows/match.md",
    "departments/content/factory.json",
    "departments/content/roles/editor.md",
    "departments/content/roles/scout.md",
    "departments/content/roles/writer.md",
    "departments/content/workflows/page.md",
    "departments/outbound/factory.json",
    "departments/outbound/roles/first-notes.md",
    "departments/outbound/roles/lists.md",
    "departments/outbound/roles/research.md",
    "departments/outbound/workflows/first-note.md",
    "departments/support/factory.json",
    "departments/support/roles/checker.md",
    "departments/support/roles/email.md",
    "departments/support/roles/triage.md",
    "departments/support/workflows/answer.md",
    "extensions/project-rules.md",
    "factory.json",
    "roles/builder.md",
    "roles/docs.md",
    "roles/planner.md",
    "roles/release.md",
    "roles/reviewer.md",
    "roles/tester.md",
    "workflows/feature.md",
    "workflows/fix.md",
    "workflows/release.md",
];

pub fn create_starter(project: &Path) -> Result<PathBuf, String> {
    if !project.is_absolute() || !project.is_dir() {
        return Err("the project folder is not on this computer".to_string());
    }
    let folder = ["factory", ".factory"]
        .map(|name| project.join(name))
        .into_iter()
        .find(|folder| fs::symlink_metadata(folder).is_err())
        .ok_or("the project already has these folders: factory, .factory")?;
    for (name, text) in PAGES {
        put(&folder.join(name), text).map_err(|error| format!("cannot write {name}: {error}"))?;
    }
    Ok(folder)
}

pub(crate) fn put(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    fs::File::create_new(path)?.write_all(text.as_bytes())
}
