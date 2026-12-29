use std::fs;
use std::path::Path;

use talos_factory::{
    Company, Lane, LoadError, MAX_REPEATS, MoveError, Outcome, ProblemKind, State, Target, Task,
    Wait, cards, check, load,
};
use tempfile::TempDir;

fn put(root: &Path, name: &str, text: &str) {
    let path = root.join(name);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn sales() -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    put(
        root,
        "factory/factory.json",
        r#"{ "openfactory": 1, "title": "Azienda" }"#,
    );
    put(
        root,
        "factory/extensions/voice.md",
        "---\nname: Voce\ndoes: dice come scriviamo\nkind: rule\n---\n",
    );
    let sales =
        |name: &str, text: &str| put(root, &format!("factory/departments/sales/{name}"), text);
    sales(
        "factory.json",
        r#"{ "openfactory": 1, "title": "Vendite", "model": "opus" }"#,
    );
    sales(
        "extensions/mail.md",
        "---\nname: Posta\ndoes: spedisce\nkind: service\nsecrets: MAIL_TOKEN\nasks: yes\n---\n",
    );
    sales(
        "roles/writer.md",
        "---\r\nname: Scrive\r\ndoes: scrive le email\r\nedits: yes\r\nreaches: voice, mail\r\nat-once: 2\r\n---\r\n# Scrive\r\n",
    );
    sales(
        "roles/editor.md",
        "---\nname: Controlla\ndoes: rilegge\nreviews: yes\nreaches: voice\n---\n",
    );
    sales(
        "workflows/outbound.md",
        "---\nname: Primo contatto\ndoes: da un nome a una email\n---\n# Primo contatto\n\n## 1. Write it\n- By: writer\n- Uses: voice\n\n```\n- By: nobody\n## Falso\n```\n<!--\n- By: nobody\n-->\n\n## 2. Check\n- By: editor\n- Next: write-it, when a fact is wrong\n- Next: send, when all is right\n\n## 3. Send\n- By: writer\n- Uses: mail\n- Asks: the person, before it goes out\n",
    );
    dir
}

fn company(dir: &TempDir) -> Company {
    load(dir.path()).unwrap()
}

fn step(id: &str) -> Target {
    Target::Step(id.to_string())
}

fn needs(wait: Wait) -> State {
    State::NeedsPerson { wait }
}

#[test]
fn reads_departments_roles_and_steps() {
    let dir = sales();
    let company = company(&dir);
    assert_eq!(check(&company), vec![]);
    let sales = company.factory("sales").unwrap();
    assert_eq!(
        (sales.title.as_str(), sales.model.as_deref()),
        ("Vendite", Some("opus"))
    );
    assert_eq!(sales.role("writer").unwrap().at_once, Some(2));
    let flow = sales.workflow("outbound").unwrap();
    assert_eq!(
        flow.steps
            .iter()
            .map(|step| step.id.as_str())
            .collect::<Vec<_>>(),
        ["write-it", "check", "send"]
    );
    assert_eq!(flow.steps[0].title, "Write it");
    assert_eq!(flow.steps[0].by, ["writer"]);
    assert_eq!(flow.steps[0].next[0].to, step("check"));
    assert_eq!(flow.steps[1].next[0].when, "when a fact is wrong");
    assert_eq!(flow.steps[2].next[0].to, Target::End);
}

#[test]
fn a_task_goes_to_the_end_only_with_the_person() {
    let dir = sales();
    let company = company(&dir);
    let task = Task::new(&company, "sales", "outbound", "285", "Plum Street").unwrap();
    assert_eq!(task.begin(&company, "editor"), Err(MoveError::WrongRole));
    let task = task.begin(&company, "writer").unwrap();
    assert_eq!(
        task.finish(&company, Outcome::Next(step("send"))),
        Err(MoveError::NotAWayOn)
    );
    let asked = task
        .finish(&company, Outcome::Ask("40 posti?".into()))
        .unwrap();
    assert_eq!(asked.state, needs(Wait::Question("40 posti?".into())));
    assert_eq!(asked.begin(&company, "writer"), Err(MoveError::NotReady));
    let task = asked
        .resume(&company)
        .unwrap()
        .begin(&company, "writer")
        .unwrap();
    let task = task
        .finish(&company, Outcome::Next(step("check")))
        .unwrap()
        .begin(&company, "editor")
        .unwrap();
    let task = task.finish(&company, Outcome::Next(step("send"))).unwrap();
    assert_eq!(
        task.state,
        needs(Wait::Approval("the person, before it goes out".into()))
    );
    let task = task
        .resume(&company)
        .unwrap()
        .begin(&company, "writer")
        .unwrap();
    assert_eq!(
        task.finish(&company, Outcome::Next(Target::End))
            .unwrap()
            .state,
        State::Done
    );
}

#[test]
fn work_sent_back_too_often_waits_for_the_person() {
    let dir = sales();
    let company = company(&dir);
    let mut task = Task::new(&company, "sales", "outbound", "1", "Giro").unwrap();
    for _ in 0..MAX_REPEATS {
        assert_eq!(task.state, State::Ready);
        task = task
            .begin(&company, "writer")
            .unwrap()
            .finish(&company, Outcome::Next(step("check")))
            .unwrap();
        task = task
            .begin(&company, "editor")
            .unwrap()
            .finish(&company, Outcome::Next(step("write-it")))
            .unwrap();
    }
    assert_eq!(task.state, needs(Wait::Repeated));
    assert_eq!(task.resume(&company).unwrap().state, State::Ready);
    assert_eq!(task.decide(&company, &step("check")).unwrap().step, "check");
}

#[test]
fn every_task_is_in_one_lane() {
    let dir = sales();
    let company = company(&dir);
    let new = |id: &str| Task::new(&company, "sales", "outbound", id, id).unwrap();
    let working = new("b").begin(&company, "writer").unwrap();
    let asks = working.finish(&company, Outcome::Ask("?".into())).unwrap();
    let tasks = [
        new("a"),
        working,
        Task {
            id: "c".into(),
            ..asks
        },
    ];
    let shown = cards(&company, &tasks);
    let lanes: Vec<Lane> = shown.iter().map(|card| card.lane).collect();
    assert_eq!(lanes, [Lane::Todo, Lane::Working, Lane::NeedsPerson]);
    assert!(
        shown
            .iter()
            .all(|card| card.role.as_deref() == Some("writer"))
    );
    assert!(shown.iter().all(|card| card.at < card.of));
    let saved = serde_json::to_string(&tasks[2]).unwrap();
    assert_eq!(serde_json::from_str::<Task>(&saved).unwrap(), tasks[2]);
}

#[test]
fn finds_what_is_wrong() {
    let dir = sales();
    let sales = dir.path().join("factory/departments/sales");
    put(
        &sales,
        "extensions/mail.md",
        "---\nname: Posta\ndoes: spedisce\nkind: service\nsecrets: sk-abc123\nasks: yes\n---\n",
    );
    put(
        &sales,
        "roles/editor.md",
        "---\nname: Controlla\ncolour: red\nx-note: va bene\nedits: maybe\n---\n",
    );
    put(
        &sales,
        "workflows/outbound.md",
        "---\nname: A\ndoes: b\n---\n## Go\n- By: ghost, editor\n- Uses: mail\n- Next: nowhere\n",
    );
    let kinds: Vec<ProblemKind> = check(&company(&dir))
        .into_iter()
        .map(|problem| problem.kind)
        .collect();
    for kind in [
        ProblemKind::MissingFact("does".into()),
        ProblemKind::UnknownFact("colour".into()),
        ProblemKind::BadValue("edits".into()),
        ProblemKind::SecretNotAName,
        ProblemKind::UnknownRole("ghost".into()),
        ProblemKind::UnknownStep("nowhere".into()),
        ProblemKind::OutOfReach {
            role: "editor".into(),
            extension: "mail".into(),
        },
        ProblemKind::MustAsk {
            step: "go".into(),
            extension: "mail".into(),
        },
        ProblemKind::NeverEnds,
    ] {
        assert!(kinds.contains(&kind), "{kind:?} in {kinds:?}");
    }
    assert_eq!(kinds.len(), 9);
}

#[test]
fn leaves_other_folders_alone() {
    let dir = tempfile::tempdir().unwrap();
    assert!(matches!(load(dir.path()), Err(LoadError::NotFound)));
    put(dir.path(), "factory/factory.json", r#"{ "name": "altro" }"#);
    assert!(matches!(load(dir.path()), Err(LoadError::NotFound)));
    put(
        dir.path(),
        ".factory/factory.json",
        r#"{ "openfactory": 1 }"#,
    );
    assert_eq!(load(dir.path()).unwrap().main.title, "main");
    put(
        dir.path(),
        ".factory/factory.json",
        r#"{ "openfactory": 2 }"#,
    );
    assert!(matches!(
        load(dir.path()),
        Err(LoadError::UnknownVersion(_))
    ));
}
