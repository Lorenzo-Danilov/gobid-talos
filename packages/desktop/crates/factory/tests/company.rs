use std::path::Path;

use serde_json::{Value, json};
use talos_factory::{check, create_starter, load, serve};
use tempfile::TempDir;

fn project() -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    create_starter(dir.path()).unwrap();
    dir
}

fn ask(path: &Path, op: &str, more: Value) -> Result<Value, String> {
    let mut asked = json!({ "op": op, "path": path });
    for (key, value) in more.as_object().unwrap() {
        asked[key] = value.clone();
    }
    serve(asked)
}

fn hire(path: &Path, name: &str) -> Result<Value, String> {
    let agent = json!({ "name": name, "does": "keeps the\nshelves tidy", "guide": "Slowly.", "edits": true });
    ask(path, "hire", json!({ "factory": "main", "agent": agent }))
}

#[test]
fn the_brain_has_shelves_and_every_agent_reads_them() {
    let dir = project();
    let path = dir.path();
    let told = ask(
        path,
        "remember",
        json!({ "shelf": "voice", "text": "No long words" }),
    )
    .unwrap();
    assert_eq!(told["brain"]["voice"], json!(["No long words"]));
    assert_eq!(told["memory"], json!([]));
    assert!(path.join("factory/brain/voice.md").is_file());
    let brief = ask(
        path,
        "brief",
        json!({ "factory": "main", "role": "builder" }),
    )
    .unwrap();
    let prompt = brief["prompt"].as_str().unwrap();
    assert!(prompt.contains("You are \"Builder\"") && prompt.contains("- No long words"));
    assert!(prompt.ends_with("# What the person says to you"));
    let gone = ask(
        path,
        "forget",
        json!({ "shelf": "voice", "text": "No long words" }),
    )
    .unwrap();
    assert_eq!(gone["brain"]["voice"], json!([]));
}

#[test]
fn what_an_agent_learns_waits_for_the_person() {
    let dir = project();
    let path = dir.path();
    let reply = "Done.\n[factory: learned Invoices close on the 25th]\nBye.";
    let told = ask(path, "learn", json!({ "reply": reply })).unwrap();
    assert_eq!(
        told["brain"]["review"],
        json!(["Invoices close on the 25th"])
    );
    let unread = ask(path, "brief", json!({})).unwrap();
    assert!(!unread["prompt"].as_str().unwrap().contains("25th"));
    let kept = ask(
        path,
        "keep",
        json!({ "shelf": "business", "text": "Invoices close on the 25th" }),
    )
    .unwrap();
    assert_eq!(kept["brain"]["review"], json!([]));
    assert_eq!(
        kept["brain"]["business"],
        json!(["Invoices close on the 25th"])
    );
    let again = ask(path, "learn", json!({ "reply": reply })).unwrap();
    assert_eq!(again["brain"]["review"], json!([]));
}

#[test]
fn a_task_s_reply_leaves_what_was_learned_out_of_the_note() {
    let dir = project();
    let path = dir.path();
    let new = json!({ "factory": "main", "workflow": "feature", "id": "a", "title": "Dark mode" });
    let task = ask(path, "new", new).unwrap()["task"].clone();
    let begun = ask(
        path,
        "move",
        json!({ "task": task, "change": { "do": "start" } }),
    )
    .unwrap();
    assert!(
        begun["prompt"]
            .as_str()
            .unwrap()
            .contains("[factory: learned the fact]")
    );
    let text = "The plan.\n[factory: learned Two themes only]\n[factory: next approve]";
    let moved = ask(
        path,
        "move",
        json!({ "task": begun["task"], "change": { "do": "reply", "text": text } }),
    )
    .unwrap();
    assert_eq!(moved["task"]["notes"][0]["text"], "The plan.");
    assert_eq!(
        load(path).unwrap().brain[&talos_factory::Shelf::Review],
        vec!["Two themes only"]
    );
}

#[test]
fn an_agent_is_hired_once_and_let_go_when_nobody_needs_it() {
    let dir = project();
    let path = dir.path();
    let told = hire(path, "Shelf  Keeper").unwrap();
    assert_eq!(told["role"], "shelf-keeper");
    let company = load(path).unwrap();
    assert_eq!(check(&company), vec![]);
    assert_eq!(
        company.main.role("shelf-keeper").unwrap().does,
        "keeps the shelves tidy"
    );
    assert!(hire(path, "shelf keeper").is_err());
    assert!(hire(path, "../..").is_err());
    assert!(hire(path, "nul").is_err());
    let go = |role: &str| ask(path, "let_go", json!({ "factory": "main", "role": role }));
    assert!(go("builder").unwrap_err().contains("needed"));
    go("shelf-keeper").unwrap();
    assert!(path.join("factory/archive/shelf-keeper.md").is_file());
    hire(path, "Shelf Keeper").unwrap();
    go("shelf-keeper").unwrap();
    assert!(path.join("factory/archive/shelf-keeper-2.md").is_file());
    assert_eq!(check(&load(path).unwrap()), vec![]);
}

#[test]
fn everything_in_the_market_can_be_hired_without_problems() {
    let dir = project();
    let path = dir.path();
    let market = serve(json!({ "op": "market" })).unwrap();
    for agent in market["agents"].as_array().unwrap() {
        let told = ask(
            path,
            "hire",
            json!({ "factory": "content", "agent": agent }),
        )
        .unwrap();
        assert_eq!(told["role"], agent["id"]);
        assert!(
            ["work", "customers", "making", "numbers"].contains(&agent["area"].as_str().unwrap())
        );
    }
    for team in market["teams"].as_array().unwrap() {
        let (id, agents) = (&team["id"], team["agents"].as_array().unwrap());
        assert!(agents.len() > 2 && !team["flows"].as_array().unwrap().is_empty());
        let here = path.join("factory/departments").join(id.as_str().unwrap());
        assert_eq!(
            ask(path, "hire_team", json!({ "team": id })).is_err(),
            here.join("roles").is_dir() && load(path).unwrap().departments.len() < 5
        );
    }
    let company = load(path).unwrap();
    assert_eq!(check(&company), vec![]);
    assert_eq!(company.departments.len(), 7);
    assert!(ask(path, "hire_team", json!({ "team": "../x" })).is_err());
}

#[test]
fn only_the_project_s_own_files_are_shown() {
    let dir = project();
    let path = dir.path().join("factory");
    let project = tempfile::tempdir().unwrap();
    let inside = project.path();
    std::fs::write(inside.join("notes.md"), "# Notes\nOne").unwrap();
    std::fs::write(inside.join(".env.local"), "KEY=1").unwrap();
    std::fs::write(inside.join("photo.png"), [0, 1]).unwrap();
    std::os::unix::fs::symlink(path.join("factory.json"), inside.join("link.json")).unwrap();
    let files = json!([
        "notes.md",
        ".env.local",
        "photo.png",
        "link.json",
        "gone.md",
        path.join("factory.json")
    ]);
    let told = ask(inside, "files", json!({ "files": files })).unwrap();
    let list = told["files"].as_array().unwrap();
    let names: Vec<&str> = list.iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["notes.md", "photo.png"]);
    assert_eq!(list[0]["lines"], json!(["# Notes", "One"]));
    assert_eq!(
        (&list[0]["kind"], &list[1]["kind"]),
        (&json!("document"), &json!("image"))
    );
    let read = |file: &str| ask(inside, "file", json!({ "file": file }));
    assert_eq!(read("notes.md").unwrap()["text"], "# Notes\nOne");
    assert!(
        read(".env.local").is_err() && read("link.json").is_err() && read("photo.png").is_err()
    );
}

#[test]
fn no_more_agents_work_at_once_than_the_person_wants() {
    let dir = project();
    let path = dir.path();
    let tasks: Vec<Value> = [
        ("main", "feature"),
        ("content", "page"),
        ("support", "answer"),
    ]
    .iter()
    .map(|(factory, workflow)| {
        let new = json!({ "factory": factory, "workflow": workflow, "id": factory, "title": "T" });
        ask(path, "new", new).unwrap()["task"].clone()
    })
    .collect();
    let due = |most: Value| {
        ask(path, "due", json!({ "tasks": tasks, "most": most })).unwrap()["start"]
            .as_array()
            .unwrap()
            .len()
    };
    assert_eq!((due(json!(null)), due(json!(2)), due(json!(0))), (3, 2, 0));
}
