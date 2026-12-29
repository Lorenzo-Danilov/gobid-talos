use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde_json::{Value, json};

use crate::load::{factory_folder, settings_of};
use crate::model::Person;

const SETTINGS: &str = "factory.json";
const MAX_NAME: usize = 60;
const WORDS: [&str; 5] = ["todo", "working", "checking", "done", "today"];

pub fn people(settings: &Value) -> Vec<Person> {
    let listed = settings.get("people").and_then(Value::as_array);
    listed.into_iter().flatten().filter_map(person).collect()
}

pub fn words(settings: &Value) -> BTreeMap<String, String> {
    WORDS
        .into_iter()
        .filter_map(|key| {
            let word = settings.get("words")?.get(key)?.as_str()?.trim();
            (!word.is_empty()).then(|| (key.to_string(), word.to_string()))
        })
        .collect()
}

pub fn put_in_charge(project: &Path, factory: &str, name: &str, title: &str) -> Result<(), String> {
    let (name, title) = (plain(name)?, plain(title)?);
    let folder = factory_folder(project, factory).map_err(|error| error.to_string())?;
    let path = folder.join(SETTINGS);
    if !fs::symlink_metadata(&path).is_ok_and(|found| found.is_file()) {
        return Err(format!("cannot write {SETTINGS}: not a plain file"));
    }
    let settings = settings_of(&folder)
        .map_err(|error| error.to_string())?
        .ok_or("no such factory")?;
    let others = settings
        .get("people")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|other| other["runs"] != json!(true))
        .cloned();
    let lead = (!name.is_empty()).then(|| json!({ "name": name, "title": title, "runs": true }));
    let all: Vec<Value> = lead.into_iter().chain(others).collect();
    let mut kept = settings.as_object().cloned().unwrap_or_default();
    kept.insert("people".to_string(), Value::Array(all));
    let text = serde_json::to_string_pretty(&kept).map_err(|error| error.to_string())?;
    fs::write(&path, text + "\n").map_err(|error| format!("cannot write {SETTINGS}: {error}"))
}

fn person(listed: &Value) -> Option<Person> {
    let text = |key: &str| {
        listed
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            .to_string()
    };
    let name = text("name");
    (!name.is_empty()).then(|| Person {
        name,
        title: text("title"),
        runs: listed["runs"] == json!(true),
    })
}

fn plain(text: &str) -> Result<String, String> {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() > MAX_NAME {
        return Err(format!("too long: at most {MAX_NAME} characters"));
    }
    Ok(line)
}
