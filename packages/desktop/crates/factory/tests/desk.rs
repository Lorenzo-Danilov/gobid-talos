use std::path::Path;

use serde_json::{Value, json};
use talos_factory::{check, create_starter, load, serve};
use tempfile::TempDir;

fn project() -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    create_starter(dir.path()).unwrap();
    dir
}

fn new(path: &Path, id: &str, workflow: &str) -> Value {
    serve(json!({
        "op": "new", "path": path, "factory": "main", "workflow": workflow,
        "id": id, "title": "Dark mode", "brief": "A switch in the settings",
    }))
    .unwrap()["task"]
        .clone()
}

fn go(path: &Path, task: &Value, change: Value) -> Value {
    serve(json!({ "op": "move", "path": path, "task": task, "change": change })).unwrap()
}

fn reply(path: &Path, task: &Value, text: &str) -> Value {
    go(path, task, json!({ "do": "reply", "text": text }))["task"].clone()
}

#[test]
fn the_starter_factory_has_no_problems_and_never_overwrites() {
    let dir = project();
    assert_eq!(check(&load(dir.path()).unwrap()), vec![]);
    let second = create_starter(dir.path()).unwrap();
    assert!(second.ends_with(".factory"));
    assert!(create_starter(dir.path()).is_err());
}

#[test]
fn a_person_can_be_put_in_charge_of_a_factory() {
    let dir = project();
    let path = dir.path();
    let put = |factory: &str, name: &str| {
        serve(
            json!({ "op": "in_charge", "path": path, "factory": factory, "name": name, "title": "Head  of Support" }),
        )
    };
    let lead = |company: &Value| {
        company["departments"]
            .as_array()
            .unwrap()
            .iter()
            .find(|made| made["id"] == "support")
            .unwrap()
            .clone()
    };
    let known = lead(&put("support", " Kofi ").unwrap()["company"]);
    assert_eq!(
        known["people"],
        json!([{ "name": "Kofi", "title": "Head of Support", "runs": true }])
    );
    assert_eq!(
        (&known["goal"], &known["words"]["todo"]),
        (
            &json!("Every customer hears back the same day"),
            &json!("New")
        )
    );
    assert_eq!(
        lead(&put("support", "Ada").unwrap()["company"])["people"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        lead(&put("support", "").unwrap()["company"])["people"],
        json!([])
    );
    assert!(put("nowhere", "Ada").is_err());
    assert!(put("support", &"a".repeat(61)).is_err());
}

#[test]
fn an_agent_from_outside_runs_with_its_own_tool() {
    let dir = project();
    let path = dir.path();
    let page = path.join("factory/roles/planner.md");
    let text =
        std::fs::read_to_string(&page)
            .unwrap()
            .replacen("never:", "harness: codex\nnever:", 1);
    std::fs::write(&page, text).unwrap();
    assert_eq!(check(&load(path).unwrap()), vec![]);
    let begun = go(path, &new(path, "a", "feature"), json!({ "do": "start" }));
    assert_eq!(begun["harness"], "codex");
}

#[test]
fn a_project_without_a_factory_is_not_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let open = serve(json!({ "op": "open", "path": dir.path() })).unwrap();
    assert_eq!(open["company"], Value::Null);
    assert!(serve(json!({ "op": "open", "path": "relative" })).is_err());
}

#[test]
fn a_feature_goes_from_the_plan_to_the_end() {
    let dir = project();
    let path = dir.path();
    let task = new(path, "a", "feature");
    let begun = go(path, &task, json!({ "do": "start" }));
    let prompt = begun["prompt"].as_str().unwrap();
    for part in [
        "You are \"Planner\"",
        "A switch in the settings",
        "Write the plan the builder will follow.",
        "Do not change any file",
        "Project rules",
        "[factory: next approve]",
        "[factory: ask your question]",
    ] {
        assert!(prompt.contains(part), "{part} in {prompt}");
    }
    let planned = reply(
        path,
        &begun["task"],
        "Add a switch.\n\n`[Factory: next approve]`\n",
    );
    assert_eq!(planned["state"]["wait"]["why"], "person_step");
    assert_eq!(planned["notes"][0]["text"], "Add a switch.");
    let approved = go(
        path,
        &planned,
        json!({ "do": "decide", "to": { "kind": "step", "step": "build" }, "note": "Off by default" }),
    )["task"]
        .clone();
    let building = go(path, &approved, json!({ "do": "start" }));
    let prompt = building["prompt"].as_str().unwrap();
    assert!(prompt.contains("Add a switch.") && prompt.contains("Off by default"));
    assert!(!prompt.contains("Do not change any file"));
    let built = reply(path, &building["task"], "Done.\n[factory: next review]");
    let reviewing = go(path, &built, json!({ "do": "start" }))["task"].clone();
    let reviewed = reply(path, &reviewing, "Nothing open.\n[factory: next accept]");
    let done = go(
        path,
        &reviewed,
        json!({ "do": "decide", "to": { "kind": "end" } }),
    );
    assert_eq!(done["task"]["state"]["is"], "done");
}

#[test]
fn a_question_goes_on_in_the_same_chat() {
    let dir = project();
    let path = dir.path();
    let begun = go(path, &new(path, "a", "fix"), json!({ "do": "start" }))["task"].clone();
    let asked = reply(
        path,
        &begun,
        "I need to know.\n[factory: ask Which browser?]",
    );
    assert_eq!(
        asked["state"]["wait"],
        json!({ "why": "question", "about": "Which browser?" })
    );
    let empty = json!({ "op": "move", "path": path, "task": asked, "change": { "do": "resume" } });
    assert!(serve(empty).is_err());
    let told = go(path, &asked, json!({ "do": "resume", "note": "Firefox" }));
    assert_eq!(
        told["task"]["state"],
        json!({ "is": "working", "role": "builder" })
    );
    let say = told["say"].as_str().unwrap();
    assert!(say.starts_with("Firefox\n") && say.contains("[factory: next review]"));
}

#[test]
fn what_is_not_clear_waits_for_the_person() {
    let dir = project();
    let path = dir.path();
    let begun = go(path, &new(path, "a", "fix"), json!({ "do": "start" }))["task"].clone();
    for text in [
        "All done!",
        "",
        "[factory: end]",
        "[factory: next nowhere]",
        "[factory: next review] and more",
        "[factory: ask]",
        "però è già così",
    ] {
        let task = reply(path, &begun, text);
        assert_eq!(task["state"]["wait"]["why"], "unclear", "{text}");
    }
    let failed = reply(path, &begun, "[factory: failed no network]");
    assert_eq!(
        failed["state"]["wait"],
        json!({ "why": "failed", "about": "no network" })
    );
    let again = go(path, &failed, json!({ "do": "resume" }))["task"].clone();
    assert_eq!(again["state"]["is"], "ready");
    let asked = go(path, &begun, json!({ "do": "asked_in_chat" }))["task"].clone();
    assert_eq!(asked["state"]["wait"]["why"], "in_chat");
    let answered = go(path, &asked, json!({ "do": "answered_in_chat" }));
    assert_eq!(answered["task"]["state"]["is"], "working");
}

#[test]
fn a_role_takes_one_task_at_a_time_unless_its_page_says_more() {
    let dir = project();
    let path = dir.path();
    let view = |tasks: &[Value]| {
        serve(json!({ "op": "view", "path": path, "tasks": tasks })).unwrap()["cards"].clone()
    };
    let due = |tasks: &[Value]| {
        serve(json!({ "op": "due", "path": path, "tasks": tasks })).unwrap()["start"].clone()
    };
    let tasks = [
        new(path, "a", "fix"),
        new(path, "b", "fix"),
        new(path, "c", "feature"),
    ];
    assert_eq!(due(&tasks), json!(["a", "c"]));
    let begun = go(path, &tasks[0], json!({ "do": "start" }));
    let tasks = [begun["saved"].clone(), json!(tasks[1].to_string())];
    assert_eq!(due(&tasks), json!([]));
    let shown = view(&tasks);
    let lanes = [&shown[0]["lane"], &shown[1]["lane"]];
    assert_eq!(lanes, [&json!("working"), &json!("todo")]);
    assert_eq!((&shown[0]["at"], &shown[0]["of"]), (&json!(0), &json!(2)));
}

#[test]
fn what_the_person_settles_in_the_chat_moves_the_task() {
    let dir = project();
    let path = dir.path();
    let begun = go(path, &new(path, "a", "fix"), json!({ "do": "start" }))["task"].clone();
    let asked = reply(path, &begun, "[factory: ask Which browser?]");
    let moved = reply(path, &asked, "Firefox then.\n[factory: next review]");
    assert_eq!(
        (&moved["step"], &moved["state"]["is"]),
        (&json!("review"), &json!("ready"))
    );
    let waiting = new(path, "b", "fix");
    let late = json!({ "do": "reply", "text": "[factory: next review]" });
    assert!(serve(json!({ "op": "move", "path": path, "task": waiting, "change": late })).is_err());
}

#[test]
fn a_review_is_shown_as_checking_and_an_end_as_done() {
    let dir = project();
    let path = dir.path();
    let begun = go(path, &new(path, "a", "fix"), json!({ "do": "start" }))["task"].clone();
    let fixed = reply(path, &begun, "Fixed.\n[factory: next review]");
    let checking = go(path, &fixed, json!({ "do": "start" }))["task"].clone();
    let done = reply(path, &checking, "Nothing open.\n[factory: end]");
    let shown = serve(json!({ "op": "view", "path": path, "tasks": [checking, done] })).unwrap();
    assert_eq!(shown["cards"][0]["lane"], "checking");
    assert_eq!(shown["cards"][0]["role"], "reviewer");
    assert_eq!(shown["cards"][1]["lane"], "done");
    assert_eq!(shown["cards"][1]["at"], shown["cards"][1]["of"]);
}

#[test]
fn every_agent_reads_the_goal_and_what_the_person_wrote_in_the_memory() {
    let dir = project();
    let path = dir.path();
    let page = path.join("factory/memory.md");
    std::fs::write(&page, "# Ours\n\n- Never touch the payments").unwrap();
    let ask = |op: &str, text: &str| serve(json!({ "op": op, "path": path, "text": text }));
    let kept = ask("remember", "  Dates are\nday first ").unwrap();
    let lines = json!(["Never touch the payments", "Dates are day first"]);
    assert_eq!(kept["memory"], lines);
    assert_eq!(
        ask("remember", "Dates are day first").unwrap()["memory"],
        lines
    );
    assert!(ask("remember", " ").is_err());
    assert!(ask("remember", &"a".repeat(301)).is_err());
    let begun = go(path, &new(path, "a", "fix"), json!({ "do": "start" }));
    let prompt = begun["prompt"].as_str().unwrap();
    for part in [
        "What this factory is for: Every release",
        "- Dates are day first",
    ] {
        assert!(prompt.contains(part), "{part} in {prompt}");
    }
    let left = ask("forget", "Never touch the payments").unwrap();
    assert_eq!(left["memory"], json!(["Dates are day first"]));
    let text = std::fs::read_to_string(page).unwrap();
    assert_eq!(text, "# Ours\n\n- Dates are day first\n");
}

#[cfg(unix)]
#[test]
fn the_memory_never_leaves_the_factory_folder() {
    let dir = project();
    let outside = dir.path().join("outside.txt");
    std::fs::write(&outside, "- mine").unwrap();
    std::os::unix::fs::symlink(&outside, dir.path().join("factory/memory.md")).unwrap();
    let asked = json!({ "op": "remember", "path": dir.path(), "text": "anything" });
    assert!(serve(asked).is_err());
    assert_eq!(std::fs::read_to_string(&outside).unwrap(), "- mine");
}
