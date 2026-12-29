use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::rc::Rc;

use serde_json::{Value as Json, json};
use zgx_script::{ScriptHost, Value, testing::TestApp};

use super::examples_tests::builtin;
use super::{expose_own, expose_surface, json_value, value_json};
use crate::factory::PLUGIN;

type Heard = Rc<RefCell<Vec<(String, Json)>>>;
type Chats = Rc<RefCell<BTreeMap<String, Json>>>;
type Answer = Rc<dyn Fn(&Json) -> Result<Json, String>>;

const SIZE: (f32, f32) = (1280., 800.);

struct Desk {
    app: TestApp,
    heard: Heard,
    chats: Chats,
    dir: tempfile::TempDir,
}

fn chats() -> Answer {
    let made = RefCell::new(0);
    Rc::new(move |asked| match asked["op"].as_str() {
        Some("new_chat") => {
            *made.borrow_mut() += 1;
            Ok(json!({ "status": "sent", "chat": format!("c{}", made.borrow()), "id": "m" }))
        }
        Some("send_message") => Ok(json!({ "status": "sent", "delivery": "run" })),
        _ => Ok(json!({})),
    })
}

fn desk(answer: Answer, with_factory: bool) -> Desk {
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("atlas");
    std::fs::create_dir_all(&project).unwrap();
    if with_factory {
        talos_factory::create_starter(&project).unwrap();
    }
    open(answer, dir, "atlas", &project, json!({}))
}

fn records(project: &Path, sessions: &Json) -> Value {
    json_value(
        &json!({ "profile": { "id": "u1", "name": "Ada Lovelace" }, "sessions": sessions, "projects": {
        "atlas": { "name": "Atlas", "path": project, "here": true },
        "far": { "name": "Faraway", "path": "/srv/far", "here": false },
    } }),
    )
}

fn open(
    answer: Answer,
    dir: tempfile::TempDir,
    chosen: &str,
    project: &Path,
    sessions: Json,
) -> Desk {
    open_in("software_factory_fixture.luau", answer, dir, chosen, project, sessions)
}

fn open_in(
    fixture: &str,
    answer: Answer,
    dir: tempfile::TempDir,
    chosen: &str,
    project: &Path,
    sessions: Json,
) -> Desk {
    let entry = crate::ui_dir().join(fixture);
    let (heard, chats) = (Heard::default(), Chats::default());
    let looked = chats.clone();
    let (log, db, project, chosen) = (
        heard.clone(),
        dir.path().join("db"),
        project.to_path_buf(),
        chosen.to_string(),
    );
    let app = TestApp::new(move |runtime| {
        let host = super::lend_design_system(ScriptHost::new(runtime, &entry), &entry);
        host.shared(
            "zgx.window.size",
            zgx_script::window_size_value(SIZE.0, SIZE.1),
        );
        expose_surface(&host);
        expose_own(&host, PLUGIN);
        super::locales::publish(&host, PLUGIN, &super::builtin_dir().join(PLUGIN));
        let key = |name: &str| format!("plugin.{PLUGIN}.{name}");
        host.shared(&key("store"), json_value(&json!({ "project": chosen })));
        let known = host.shared(&key("records"), Value::Nil);
        known.set(records(&project, &sessions));
        let sessions = RefCell::new(sessions);
        for name in [
            "result",
            "ack",
            "menus",
            "toast",
            "problem",
            "add_page",
            "store_set",
            "cost",
            "open_tab",
            "github_watch",
            "open_url",
        ] {
            let (heard, name) = (log.clone(), name.to_string());
            host.action(key(&name), move |v: Value| {
                heard.borrow_mut().push((name.clone(), value_json(&v)))
            });
        }
        let opened = log.clone();
        host.action("zeron.open", move |v: Value| {
            opened.borrow_mut().push(("open".into(), value_json(&v)))
        });
        let notified = log.clone();
        host.async_action(key("notify"), move |v: Value| {
            notified
                .borrow_mut()
                .push(("notify".into(), value_json(&v)));
            async { Ok(Value::from("posted")) }
        });
        let path = super::db::path_in(&db, PLUGIN).unwrap();
        host.async_action(key("db"), move |v: Value| {
            let answer = super::db::call(&path, &value_json(&v));
            async move { answer.map(|v| json_value(&v)) }
        });
        let (asked, answer) = (log.clone(), answer.clone());
        host.async_action(key("agents"), move |v: Value| {
            let v = value_json(&v);
            let reply = answer(&v);
            if let Some(chat) = reply.as_ref().ok().and_then(|r| r["chat"].as_str()) {
                sessions.borrow_mut()[chat] = json!({ "status": "working" });
                known.set(records(&project, &sessions.borrow()));
            }
            let reply = reply.map(|v| json_value(&v));
            asked.borrow_mut().push(("agents".into(), v));
            async move { reply }
        });
        crate::factory::install_desk(&host);
        let looked = looked.clone();
        host.async_action(key("look"), move |v: Value| {
            let chat = value_json(&v)["chat"]
                .as_str()
                .unwrap_or_default()
                .to_string();
            let told = looked
                .borrow()
                .get(&chat)
                .cloned()
                .unwrap_or(json!({ "lines": [], "reply": "", "writing": true }));
            async move { Ok(json_value(&told)) }
        });
        host.expose_action(key("look"), Some(super::grants::own(PLUGIN)));
        host.set_plugins(builtin(PLUGIN).plugin().into_iter().collect());
        host
    });
    app.ui.scene.borrow_mut().resize(SIZE.0, SIZE.1);
    app.frames(20);
    Desk {
        app,
        heard,
        chats,
        dir,
    }
}

impl Desk {
    fn sees(&mut self, text: &str) {
        let found = self.app.wait_until(|app| app.tree().contains(text));
        let problems = self.said("problem");
        assert!(
            found,
            "{text} isn't shown ({:?}, {problems:?}): {}",
            self.app.error(),
            self.app.tree()
        );
    }

    fn said(&self, kind: &str) -> Vec<Json> {
        self.heard
            .borrow()
            .iter()
            .filter(|(k, _)| k == kind)
            .map(|(_, v)| v.clone())
            .collect()
    }

    fn asked(&self, op: &str) -> Vec<Json> {
        self.said("agents")
            .into_iter()
            .filter(|v| v["op"] == op)
            .map(|v| v["args"].clone())
            .collect()
    }

    fn waits_for(&mut self, op: &str, count: usize) -> Json {
        let heard = self.heard.clone();
        let many = move || {
            heard
                .borrow()
                .iter()
                .filter(|(k, v)| k == "agents" && v["op"] == op)
                .count()
        };
        assert!(
            self.app.wait_until(|_| many() >= count),
            "{op} {count}: {}",
            self.app.tree()
        );
        self.asked(op)[count - 1].clone()
    }

    fn tells(&mut self, event: &str, data: Json) {
        let listeners = self
            .said("agents")
            .into_iter()
            .rfind(|v| v["op"] == "listen")
            .expect("it listens")["listeners"]
            .clone();
        let listener = listeners
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["event"] == event)
            .expect("an event's listener")["key"]
            .clone();
        let inbox = self
            .app
            .host
            .shared(&format!("plugin.{PLUGIN}.inbox"), Value::Nil);
        let mut now = value_json(&inbox.signal().with_untracked(Value::clone))
            .as_array()
            .cloned()
            .unwrap_or_default();
        now.push(json!({ "seq": now.len() + 1, "event": format!("zeron:{event}"), "here": true, "data": { "listener": listener, "data": data } }));
        inbox.set(json_value(&json!(now)));
        self.app.frames(10);
    }

    fn enters(&mut self) {
        self.enters_at("main");
    }

    fn enters_at(&mut self, factory: &str) {
        let card = format!("factory-unit-{factory}");
        self.sees("Org chart");
        self.app.wait_until(|app| app.find(&card).is_some());
        self.app.frames(40);
        assert!(
            self.app.find(&card).is_some(),
            "{card}: {}",
            self.app.tree()
        );
        self.app.click(&card);
        assert!(
            self.app
                .wait_until(|app| app.find("factory-board").is_some()),
            "{}",
            self.app.tree()
        );
        self.app.frames(40);
    }

    fn works_on(&mut self, chat: &str, lines: Json) {
        self.chats.borrow_mut().insert(
            chat.into(),
            json!({ "lines": lines, "reply": "", "writing": true }),
        );
    }

    fn shows(&mut self, chat: &str, said: &str, screen: Json) {
        let lines = json!([{ "kind": "say", "text": said }]);
        self.chats.borrow_mut().insert(
            chat.into(),
            json!({ "lines": lines, "screen": screen, "reply": "", "writing": true }),
        );
    }

    fn goes(&mut self, place: &str) {
        let tab = format!("factory-go-{place}");
        assert!(
            self.app.wait_until(|app| app.find(&tab).is_some()),
            "{tab}: {}",
            self.app.tree()
        );
        self.app.click(&tab);
        self.app.frames(60);
    }

    fn says(&mut self, who: &str, text: &str) {
        self.app
            .fill(&format!("role:textbox \"Message {who}\""), text);
        self.app.frames(5);
        self.app.click("factory-send");
        self.app.frames(20);
    }

    fn ends(&mut self, chat: &str, talk: Json, made: Json, reply: &str) {
        self.chats.borrow_mut().insert(
            chat.into(),
            json!({ "lines": [], "reply": reply, "talk": talk, "made": made, "writing": false }),
        );
        self.tells(
            "turn.finished",
            json!({ "chat": chat, "outcome": "completed", "reply": reply }),
        );
    }

    fn is_well(&mut self) {
        assert_eq!(self.app.error(), None);
        let tree = self.app.tree();
        assert!(!tree.contains("That didn't work"), "{tree}");
        assert!(
            self.said("problem").is_empty(),
            "{:?}",
            self.said("problem")
        );
    }

    fn adds(&mut self, title: &str) {
        self.adds_as(title, "");
    }

    fn adds_as(&mut self, title: &str, kind: &str) {
        self.sees("New task");
        self.app.wait_until(|app| app.find("factory-new").is_some());
        self.app.click("factory-new");
        self.app.frames(30);
        self.app.fill("role:textbox \"What to do\"", title);
        self.app.frames(5);
        if !kind.is_empty() {
            self.app.click(&format!("role:tab \"{kind}\""));
            self.app.frames(10);
        }
        self.app.click("role:button \"Create\"");
        self.app.frames(30);
    }

    fn column(&mut self, id: &str) -> String {
        self.app.frames(40);
        let tree = self.app.tree();
        let from = tree
            .find(&format!("#factory-column-{id} "))
            .expect("a column");
        let rest = &tree[from + 1..];
        rest[..rest.find("#factory-column-").unwrap_or(rest.len())].to_string()
    }

    fn opens(&mut self, title: &str) {
        self.app.frames(60);
        self.app
            .click(&format!("#factory-board >> role:button \"{title}\""));
        self.app.frames(40);
    }
}

fn shell_desk(with_page: bool) -> Desk {
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("atlas");
    std::fs::create_dir_all(&project).unwrap();
    talos_factory::create_starter(&project).unwrap();
    let desk = open_in("shell_fixture.luau", chats(), dir, "atlas", &project, json!({}));
    if with_page {
        desk.app.host.shared("plugins.pages", Value::Nil).set(json_value(&json!([
            { "plugin": PLUGIN, "plugin_name": "Software Factory", "id": "factory", "title": "Software Factory", "icon": "users-group-rounded" },
        ])));
    }
    desk.app.frames(30);
    desk
}

const CHAT: &str = "#titlebar-mode >> role:radio \"Chat\"";
const FACTORY: &str = "#titlebar-mode >> role:radio \"Factory\"";

#[test]
fn the_title_bar_switches_between_the_chats_and_the_factory() {
    let mut desk = shell_desk(true);
    let app = &mut desk.app;
    assert_eq!(app.error(), None);
    assert!(app.find(".plugin-page-row").is_none(), "one way in: {}", app.tree());
    app.click("#shell-sidebar >> role:button \"Fix the build\"");
    app.frames(30);
    let wide = app.bounds("#shell-sidebar").width;
    assert!(wide > 200., "the chats' list shows: {wide}");
    let place = app.bounds("titlebar-mode");
    let menu = app.bounds("role:button \"Sidebar view options\"");
    let tab = app.bounds("#session-tabs >> role:tab \"Fix the build\"");
    assert!(menu.x + menu.width <= place.x && place.x + place.width <= tab.x, "{menu:?} {place:?} {tab:?}");
    app.click(FACTORY);
    assert!(app.wait_until(|app| app.find("factory-go-home").is_some()), "{}", app.tree());
    assert!(app.wait_until(|app| app.bounds("#shell-sidebar").width < 1.), "the list folds: {}", app.tree());
    assert!(app.find("#session-tabs").is_none(), "no chat's tab in the factory: {}", app.tree());
    assert_eq!(app.bounds("titlebar-mode"), place, "the switch stays under the pointer");
    app.click(CHAT);
    app.frames(40);
    assert!(app.find("factory-go-home").is_none(), "{}", app.tree());
    assert!(app.find("#session-tabs >> role:tab \"Fix the build\"").is_some(), "the chat it left: {}", app.tree());
    assert!(app.find("role:textbox \"Message\"").is_some(), "{}", app.tree());
    assert!(app.wait_until(|app| app.bounds("#shell-sidebar").width == wide), "the list is back");
    assert_eq!(app.error(), None);
}

#[test]
fn a_list_folded_by_hand_stays_folded_after_the_factory() {
    let mut desk = shell_desk(true);
    let app = &mut desk.app;
    app.click("#titlebar >> role:button \"Toggle sidebar\"");
    app.frames(40);
    app.click(FACTORY);
    app.frames(40);
    app.click(CHAT);
    app.frames(40);
    assert_eq!(app.bounds("#shell-sidebar").width, 0.);
}

#[test]
fn the_settings_keep_their_list_when_opened_from_the_factory() {
    let mut desk = shell_desk(true);
    let app = &mut desk.app;
    app.click(FACTORY);
    app.frames(40);
    assert!(app.host.run_command("shell.settings"));
    assert!(app.wait_until(|app| app.find("#settings-nav").is_some() && app.bounds("#settings-nav").width > 200.), "{}", app.tree());
    app.click(FACTORY);
    assert!(app.wait_until(|app| app.find("factory-go-home").is_some()), "{}", app.tree());
}

#[test]
fn without_the_factory_s_page_there_is_no_switch() {
    let mut desk = shell_desk(false);
    assert!(desk.app.find("titlebar-mode").is_none(), "{}", desk.app.tree());
}

fn v2_shell_desk() -> Desk {
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("atlas");
    std::fs::create_dir_all(&project).unwrap();
    talos_factory::create_starter(&project).unwrap();
    let templates = dir.path().join("templates");
    crate::plugins::live::sync_zeron(&crate::ui_dir(), &templates).unwrap();
    crate::plugins::live::compose(&templates, "zeron-v2", &Default::default(), false).unwrap();
    let live = templates.join(crate::plugins::live::LIVE);
    for entry in std::fs::read_dir(crate::ui_dir()).unwrap().flatten() {
        let to = live.join(entry.file_name());
        if entry.path().extension().is_some_and(|e| e == "luau") && !to.exists() {
            std::fs::copy(entry.path(), to).unwrap();
        }
    }
    let fixture = live.join("shell_fixture.luau");
    let mut desk = open_in(fixture.to_str().unwrap(), chats(), dir, "atlas", &project, json!({}));
    desk.app.host.shared("plugins.pages", Value::Nil).set(json_value(&json!([
        { "plugin": PLUGIN, "plugin_name": "Software Factory", "id": "factory", "title": "Software Factory", "icon": "users-group-rounded" },
    ])));
    desk.app.frames(30);
    desk
}

#[test]
fn the_v2_look_has_the_switch_too() {
    let mut desk = v2_shell_desk();
    let app = &mut desk.app;
    assert_eq!(app.error(), None);
    app.click("#shell-sidebar >> role:button \"Fix the build\"");
    app.frames(40);
    let (switch, panel) = (app.bounds("titlebar-mode"), app.bounds("#titlebar >> role:button \"Panel\""));
    let header = app.bounds("#session-header");
    assert!(switch.x + switch.width <= panel.x, "{switch:?} {panel:?}");
    assert!(header.x + header.width <= switch.x, "the chat's title stops before the switch: {header:?} {switch:?}");
    app.click(FACTORY);
    assert!(app.wait_until(|app| app.find("factory-go-home").is_some()), "{}", app.tree());
    app.click(CHAT);
    assert!(app.wait_until(|app| app.find("factory-go-home").is_none() && app.find("#session-header").is_some()), "{}", app.tree());
    assert_eq!(app.error(), None);
}

#[test]
fn the_switch_has_its_room_in_the_smallest_window() {
    let mut desk = shell_desk(true);
    let app = &mut desk.app;
    app.ui.scene.borrow_mut().resize(900., 560.);
    app.frames(40);
    app.click("#shell-sidebar >> role:button \"Fix the build\"");
    app.frames(40);
    app.click("#titlebar >> role:button \"Panel\"");
    app.frames(60);
    let (switch, panel) = (app.bounds("titlebar-mode"), app.bounds("#titlebar >> role:button \"Panel\""));
    let tab = app.bounds("#session-tabs >> role:tab \"Fix the build\"");
    assert!(switch.x + switch.width <= tab.x && tab.x + tab.width <= panel.x, "{switch:?} {tab:?} {panel:?}");
}

#[test]
#[ignore = "run on purpose: writes pictures of the two modes"]
fn mode_pictures() {
    let out = PathBuf::from(std::env::var("AUDIT_OUT").expect("AUDIT_OUT: where the pictures go"));
    std::fs::create_dir_all(&out).unwrap();
    let mut desk = shell_desk(true);
    let mut painter = Painter::new(&mut desk.app);
    desk.app.click("#shell-sidebar >> role:button \"Fix the build\"");
    desk.app.frames(90);
    painter.shoot(&mut desk.app, &out.join("mode-chat.png"));
    desk.app.click(FACTORY);
    desk.app.frames(200);
    painter.shoot(&mut desk.app, &out.join("mode-factory.png"));
    if desk.app.find("factory-unit-main").is_some() {
        desk.app.click("factory-unit-main");
        desk.app.frames(200);
        painter.shoot(&mut desk.app, &out.join("mode-board.png"));
    }
    let mut desk = v2_shell_desk();
    let mut painter = Painter::new(&mut desk.app);
    desk.app.click("#shell-sidebar >> role:button \"Fix the build\"");
    desk.app.frames(90);
    painter.shoot(&mut desk.app, &out.join("mode-v2-chat.png"));
    desk.app.click(FACTORY);
    desk.app.frames(200);
    painter.shoot(&mut desk.app, &out.join("mode-v2-factory.png"));
}

#[test]
fn a_project_without_a_factory_gets_one_when_asked() {
    let mut desk = desk(chats(), false);
    desk.sees("This project has no factory yet");
    assert!(!desk.dir.path().join("atlas/factory").exists());
    desk.app.click("role:button \"Create the factory\"");
    desk.sees("18 agents · 5 factories");
    assert!(desk.dir.path().join("atlas/factory/factory.json").is_file());
    for text in [
        "Ada",
        "Engineering",
        "Outbound",
        "Support desk",
        "Back office",
        "Nobody is at work right now",
    ] {
        desk.sees(text);
    }
    desk.enters();
    for text in [
        "Every release just works",
        "To do",
        "Checking",
        "Needs you",
        "Done",
        "Ready for the next one",
    ] {
        desk.sees(text);
    }
    assert_eq!(desk.app.error(), None);
    assert!(
        desk.said("problem").is_empty(),
        "{:?}",
        desk.said("problem")
    );
}

#[test]
fn a_task_goes_through_talos_and_the_person() {
    let mut desk = desk(chats(), true);
    desk.enters();
    desk.adds("Dark mode");
    let first = desk.waits_for("new_chat", 1);
    assert_eq!(
        (&first["harness"], &first["project"]),
        (&json!("talos"), &json!("atlas"))
    );
    assert!(
        first["prompt"]
            .as_str()
            .unwrap()
            .contains("You are \"Planner\"")
    );
    desk.sees("Planner is working");
    assert!(desk.column("working").contains("Dark mode"));

    desk.tells("turn.finished", json!({ "chat": "c1", "outcome": "completed", "reply": "Add a switch.\n[factory: next approve]" }));
    desk.sees("Your turn");
    assert!(desk.column("needs_person").contains("Dark mode"));
    assert_eq!(desk.said("notify").len(), 1);
    desk.opens("Dark mode");
    desk.sees("Add a switch.");
    desk.app.click("role:button \"Go to Build\"");
    let second = desk.waits_for("new_chat", 2);
    let prompt = second["prompt"].as_str().unwrap();
    assert!(
        prompt.contains("You are \"Builder\"") && prompt.contains("Add a switch."),
        "{prompt}"
    );

    desk.tells(
        "turn.finished",
        json!({ "chat": "c2", "outcome": "completed", "reply": "[factory: ask Which colour?]" }),
    );
    desk.sees("Which colour?");
    desk.opens("Dark mode");
    desk.app.fill("role:textbox \"Note for the agent\"", "Blue");
    desk.app.frames(5);
    desk.app.click("role:button \"Send the answer\"");
    let told = desk.waits_for("send_message", 1);
    assert_eq!(told["chat"], "c2");
    assert!(told["text"].as_str().unwrap().starts_with("Blue"));
    desk.sees("Builder is working");
    assert_eq!(desk.app.error(), None);
    assert!(
        desk.said("problem").is_empty(),
        "{:?}",
        desk.said("problem")
    );
}

#[test]
fn a_refused_chat_or_an_unclear_end_waits_for_the_person() {
    let refuse: Answer = Rc::new(|asked| match asked["op"].as_str() {
        Some("new_chat") => Err("not_found: Talos isn't installed".into()),
        _ => Ok(json!({})),
    });
    let mut refused = desk(refuse, true);
    refused.enters();
    refused.adds("Dark mode");
    refused.sees("Talos isn't installed");
    assert!(refused.column("needs_person").contains("Dark mode"));
    assert_eq!(
        refused.asked("new_chat").len(),
        1,
        "it never tries again by itself"
    );

    let mut unclear = desk(chats(), true);
    unclear.enters();
    unclear.adds("Dark mode");
    unclear.sees("Planner is working");
    unclear.tells(
        "turn.finished",
        json!({ "chat": "c1", "outcome": "completed", "reply": "All done!" }),
    );
    unclear.sees("The agent didn't say where the work goes");
    assert_eq!(unclear.asked("new_chat").len(), 1);
}

#[test]
fn an_agent_that_breaks_off_waits_for_the_person() {
    let mut desk = desk(chats(), true);
    desk.enters();
    desk.adds("Dark mode");
    desk.sees("Planner is working");
    desk.tells(
        "turn.finished",
        json!({ "chat": "c1", "outcome": "errored" }),
    );
    desk.sees("The agent ended with an error");
    assert!(desk.column("needs_person").contains("Dark mode"));
    assert_eq!(desk.asked("new_chat").len(), 1);
}

#[test]
fn tasks_are_there_when_the_window_opens_again() {
    let mut first = desk(chats(), true);
    first.adds("Dark mode");
    first.sees("1 working");
    let Desk { app, dir, .. } = first;
    drop(app);
    let project = dir.path().join("atlas");
    let mut second = open(
        chats(),
        dir,
        "atlas",
        &project,
        json!({ "c1": { "status": "working" } }),
    );
    second.enters();
    second.sees("Planner is working");
    assert!(
        second.asked("new_chat").is_empty(),
        "a task at work isn't started twice"
    );
    let Desk { app, dir, .. } = second;
    drop(app);
    let mut third = open(
        chats(),
        dir,
        "atlas",
        &project,
        json!({ "c1": { "status": null } }),
    );
    third.enters();
    third.sees("The agent isn't working any more");
    assert!(third.asked("new_chat").is_empty());
}

#[test]
fn a_reply_the_app_doesn_t_hand_over_is_read_in_the_chat() {
    let mut desk = desk(chats(), true);
    desk.enters();
    desk.adds("Dark mode");
    desk.sees("Planner is working");
    let end =
        json!({ "lines": [], "reply": "Add a switch.\n[factory: next approve]", "writing": false });
    desk.chats.borrow_mut().insert("c1".into(), end);
    desk.tells(
        "turn.finished",
        json!({ "chat": "c1", "outcome": "completed", "reply": null }),
    );
    desk.sees("Your turn");
    assert!(!desk.app.tree().contains("didn't say"));
    desk.tells(
        "turn.finished",
        json!({ "chat": "c1", "outcome": "completed", "reply": null }),
    );
    desk.app.frames(120);
    assert!(
        !desk.app.tree().contains("That didn't work"),
        "{}",
        desk.app.tree()
    );
    assert!(
        desk.column("needs_person").contains("Dark mode"),
        "talking in the chat leaves the choice to the person"
    );
    desk.app.frames(60);
    desk.app.click("#factory-board >> role:button \"To Build\"");
    let second = desk.waits_for("new_chat", 2);
    assert!(second["prompt"].as_str().unwrap().contains("Add a switch."));
    assert!(
        !desk.app.tree().contains("Note for the agent"),
        "one press is enough: no window opens"
    );
    desk.sees("Builder is working");
    assert!(desk.column("working").contains("Dark mode"));
    assert_eq!(desk.app.error(), None);
}

#[test]
fn what_an_agent_does_shows_while_it_works() {
    let mut desk = desk(chats(), true);
    desk.enters();
    desk.adds("Dark mode");
    desk.works_on(
        "c1",
        json!([{ "kind": "read", "text": "src/theme.ts" }, { "kind": "run", "text": "bun test" }]),
    );
    desk.sees("$ bun test");
    desk.sees("Reads src/theme.ts");
    desk.app.click("factory-back");
    desk.sees("1 working");
    assert_eq!(desk.app.error(), None);
}

#[test]
fn the_computers_show_the_code_and_the_commands() {
    let mut desk = desk(chats(), true);
    desk.enters();
    desk.adds("Dark mode");
    desk.shows("c1", "Writing the theme", json!({ "kind": "code", "title": "theme.ts", "from": 12, "lines": ["export const theme = {", "  \"{dark}\": 1", "}"] }));
    for text in [
        "theme.ts",
        "export const theme = {",
        "{dark}",
        "12",
        "Writing the theme",
    ] {
        desk.sees(text);
    }
    desk.shows(
        "c1",
        "Trying it",
        json!({ "kind": "run", "title": "bun test", "from": 1, "lines": ["14 pass"] }),
    );
    for text in ["Terminal", "$ bun test", "14 pass", "#1"] {
        desk.sees(text);
    }
    assert_eq!(desk.app.error(), None);
}

#[test]
fn a_person_runs_a_factory_and_the_page_says_so() {
    let mut desk = desk(chats(), true);
    desk.sees("Who runs it?");
    desk.app.frames(40);
    desk.app.click("factory-lead-main");
    desk.app.frames(30);
    desk.app.fill("role:textbox \"Name\"", "Marta Rossi");
    desk.app
        .fill("role:textbox \"What they do\"", "Engineering Lead");
    desk.app.click("role:button \"Save\"");
    desk.sees("Marta Rossi");
    let saved =
        std::fs::read_to_string(desk.dir.path().join("atlas/factory/factory.json")).unwrap();
    assert!(
        saved.contains("Marta Rossi") && saved.contains("Every release just works"),
        "{saved}"
    );
    desk.enters();
    desk.sees("Marta Rossi runs it");
    desk.sees("Needs you");
    assert_eq!(desk.app.error(), None);
}

#[test]
fn a_new_task_belongs_to_the_factory_on_screen() {
    let mut desk = desk(chats(), true);
    desk.enters_at("outbound");
    desk.adds("Bakeries in Turin");
    desk.waits_for("new_chat", 1);
    desk.sees("Lists is working");
    assert!(
        desk.column("working").contains("Bakeries in Turin"),
        "{}",
        desk.app.tree()
    );
    assert_eq!(desk.app.error(), None);
}

#[test]
fn the_search_opens_what_it_finds() {
    let mut desk = desk(chats(), true);
    desk.sees("18 agents");
    desk.app.frames(40);
    desk.app.fill("role:textbox \"Search\"", "checker");
    desk.sees("reads the answer before a person does");
    desk.app.click("role:button \"Checker\"");
    desk.sees("Works in Support desk");
    desk.sees("Message Checker");
    assert_eq!(desk.app.error(), None);
}

#[test]
fn an_agent_talks_and_what_it_makes_and_learns_is_kept() {
    let mut desk = desk(chats(), true);
    let project = desk.dir.path().join("atlas");
    std::fs::write(project.join("dates.md"), "# Dates\nDay first.").unwrap();
    desk.goes("agents");
    desk.sees("Knows everyone here");
    desk.app.click("factory-agent-planner");
    desk.app.frames(60);
    desk.sees("Works in Engineering");
    desk.says("Planner", "How do we write dates?");
    let first = desk.waits_for("new_chat", 1);
    assert_eq!(first["harness"], "talos");
    let prompt = first["prompt"].as_str().unwrap();
    assert!(
        prompt.contains("You are \"Planner\"") && prompt.ends_with("\n\nHow do we write dates?"),
        "{prompt}"
    );
    desk.sees("How do we write dates?");
    let talk = json!([
        { "from": "person", "text": "How do we write dates?" },
        { "from": "steps", "n": 12 },
        { "from": "agent", "text": "Day first. I wrote it down." },
    ]);
    desk.ends(
        "c1",
        talk,
        json!(["dates.md"]),
        "Day first. I wrote it down.\n[factory: learned Dates are day first]",
    );
    desk.sees("Day first. I wrote it down.");
    desk.sees("12 steps");
    desk.says("Planner", "Thanks");
    assert_eq!(
        desk.waits_for("send_message", 1),
        json!({ "chat": "c1", "text": "Thanks" })
    );
    desk.goes("brain");
    desk.sees("1 thing to review");
    desk.app.click("role:button \"Review\"");
    desk.app.frames(60);
    desk.sees("Dates are day first");
    desk.app.click("role:button \"Keep\"");
    desk.sees("Nothing to review.");
    let memory = std::fs::read_to_string(project.join("factory/memory.md")).unwrap();
    assert_eq!(memory, "- Dates are day first\n");
    desk.goes("artifacts");
    desk.sees("dates.md");
    desk.app.frames(40);
    desk.app.click("role:button \"dates.md\"");
    desk.sees("Talk about it");
    desk.sees("Day first.");
    desk.is_well();
}

#[test]
fn a_note_in_the_brain_reaches_the_next_agent() {
    let mut desk = desk(chats(), true);
    desk.goes("brain");
    desk.app.click("factory-area-voice");
    desk.app.frames(60);
    desk.app
        .fill("role:textbox \"Add a note\"", "No long words");
    desk.app.keys("enter");
    desk.sees("Forget “No long words”");
    for (area, text) in [("playbooks", "New feature"), ("people", "Nobody yet.")] {
        desk.app.click(&format!("factory-area-{area}"));
        desk.sees(text);
        desk.app.frames(40);
    }
    desk.adds("Dark mode");
    let first = desk.waits_for("new_chat", 1);
    assert!(
        first["prompt"]
            .as_str()
            .unwrap()
            .contains("- No long words")
    );
    desk.is_well();
}

#[test]
fn an_agent_is_hired_and_let_go_from_the_page() {
    let mut desk = desk(chats(), true);
    let page = desk.dir.path().join("atlas/factory/roles/weekly-report.md");
    desk.goes("market");
    desk.sees("Weekly report");
    desk.app
        .fill("role:textbox \"Search the marketplace\"", "weekly");
    desk.app.frames(60);
    desk.app
        .click("role:group \"Weekly report\" >> role:button \"Add\"");
    desk.sees("What it never does");
    desk.app.frames(40);
    desk.app.click("role:button \"Hire\"");
    desk.sees("Message Weekly report");
    assert!(page.is_file());
    desk.app.frames(60);
    desk.app.click("role:button \"Let go\"");
    desk.sees("Let Weekly report go?");
    desk.app.frames(40);
    desk.app.click("role:dialog >> role:button \"Let go\"");
    assert!(desk.app.wait_until(|_| !page.exists()));
    desk.sees("Message Talos");
    desk.is_well();
}

#[test]
fn a_ready_made_team_joins_as_a_factory() {
    let mut desk = desk(chats(), true);
    desk.goes("market");
    desk.sees("Nobody looks after this yet: Finance");
    desk.app.frames(40);
    desk.app
        .click("#factory-suggestion >> role:button \"Add the team\"");
    desk.sees("Nobody looks after this yet: Recruiting");
    let made = desk
        .dir
        .path()
        .join("atlas/factory/departments/finance/factory.json");
    assert!(made.is_file());
    desk.app.frames(60);
    desk.app
        .click("role:group \"Finance\" >> role:button \"Open\"");
    desk.sees("No surprise at the end of the month");
    desk.is_well();
}

#[test]
fn held_work_waits_until_it_is_let_go_on() {
    let mut desk = desk(chats(), true);
    desk.goes("settings");
    desk.app.click("role:switch \"Hold new work\"");
    desk.adds("Dark mode");
    desk.app.frames(120);
    assert!(desk.asked("new_chat").is_empty());
    desk.app.click("role:switch \"Hold new work\"");
    desk.waits_for("new_chat", 1);
    desk.is_well();
}

#[test]
fn what_is_on_the_schedule_and_was_missed_runs_once() {
    let mut first = desk(chats(), true);
    first.goes("agents");
    first.app.click("factory-agent-planner");
    first.app.frames(60);
    first.app.click("factory-panel-plans");
    first.app.frames(40);
    first
        .app
        .fill("role:textbox \"What to do\"", "Sum up the week");
    first.app.frames(5);
    first.app.click("role:button \"Add to the schedule\"");
    first.sees("Remove “Sum up the week”");
    first.sees("Weekdays at 9:00");
    first.is_well();
    assert!(first.asked("new_chat").is_empty(), "it waits for its time");
    let Desk { app, dir, .. } = first;
    drop(app);
    let path = super::db::path_in(&dir.path().join("db"), PLUGIN).unwrap();
    let late =
        json!({ "op": "exec", "sql": "UPDATE plans SET last = 0, every = 'day'", "params": [] });
    super::db::call(&path, &late).unwrap();
    let project = dir.path().join("atlas");
    let mut second = open(chats(), dir, "atlas", &project, json!({}));
    let sent = second.waits_for("new_chat", 1);
    assert!(
        sent["prompt"]
            .as_str()
            .unwrap()
            .ends_with("\n\nSum up the week")
    );
    second.app.frames(200);
    assert_eq!(second.asked("new_chat").len(), 1);
    second.is_well();
}

#[test]
fn a_report_opens_with_the_text_and_sends_nothing() {
    let mut desk = desk(chats(), true);
    desk.goes("report");
    desk.app.fill(
        "role:textbox \"What happened?\"",
        "The board & the chart\ndiffer",
    );
    desk.app.frames(5);
    desk.app.click("role:button \"Open the report\"");
    desk.app.frames(10);
    let opened = desk.said("open_url");
    let url = opened[0].as_str().unwrap();
    assert!(
        url.ends_with("?title=Software%20Factory%3A%20The%20board%20%26%20the%20chart&body=The%20board%20%26%20the%20chart%0Adiffer"),
        "{url}"
    );
    desk.is_well();
}

#[test]
fn an_agent_from_outside_is_shown_apart_and_uses_its_tool() {
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("atlas");
    std::fs::create_dir_all(&project).unwrap();
    talos_factory::create_starter(&project).unwrap();
    let page = project.join("factory/roles/planner.md");
    let text =
        std::fs::read_to_string(&page)
            .unwrap()
            .replacen("never:", "harness: codex\nnever:", 1);
    std::fs::write(&page, text).unwrap();
    let mut desk = open(chats(), dir, "atlas", &project, json!({}));
    desk.sees("Outside agent, from Codex");
    desk.sees("17 agents · 5 factories · 1 outside agent");
    desk.enters();
    desk.adds("Dark mode");
    assert_eq!(desk.waits_for("new_chat", 1)["harness"], "codex");
    assert_eq!(desk.app.error(), None);
}

#[test]
fn the_overview_says_what_waits_and_settles_it() {
    let mut desk = desk(chats(), true);
    desk.adds("Dark mode");
    desk.waits_for("new_chat", 1);
    desk.tells(
        "turn.finished",
        json!({ "chat": "c1", "outcome": "completed", "reply": "[factory: next approve]" }),
    );
    desk.sees("1 waiting on you");
    desk.app.click("factory-waiting");
    desk.sees("1 needs you.");
    assert!(desk.app.tree().contains(", Ada."), "{}", desk.app.tree());
    desk.app.frames(60);
    desk.app.click("role:button \"To Build\"");
    desk.waits_for("new_chat", 2);
    desk.sees("Nothing needs you.");
    assert_eq!(desk.app.error(), None);
}

#[test]
fn the_memory_is_written_and_taken_back_from_the_page() {
    let mut desk = desk(chats(), true);
    let page = desk.dir.path().join("atlas/factory/memory.md");
    desk.enters();
    desk.app.fill(
        "role:textbox \"Something to remember\"",
        "Dates are day first",
    );
    desk.app.frames(5);
    desk.app.keys("enter");
    desk.sees("Forget “Dates are day first”");
    assert_eq!(
        std::fs::read_to_string(&page).unwrap(),
        "- Dates are day first\n"
    );
    desk.adds("Dark mode");
    let first = desk.waits_for("new_chat", 1);
    assert!(
        first["prompt"]
            .as_str()
            .unwrap()
            .contains("- Dates are day first")
    );
    desk.app
        .click("role:button \"Forget “Dates are day first”\"");
    assert!(
        desk.app
            .wait_until(|_| std::fs::read_to_string(&page).unwrap().is_empty())
    );
    assert_eq!(desk.app.error(), None);
}

#[test]
fn only_this_computer_s_projects_are_offered() {
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().to_path_buf();
    let mut desk = open(chats(), dir, "far", &project, json!({}));
    desk.sees("Choose a project");
    desk.app.click("role:button \"Project\"");
    desk.app.frames(10);
    let tree = desk.app.tree();
    assert!(
        tree.contains("\"Atlas\"") && !tree.contains("\"Faraway\""),
        "{tree}"
    );
}

#[test]
fn no_other_plugin_reaches_the_factory_or_its_chats() {
    for asked in [
        "factory\", { op = \"open\", path = \"/\" }",
        "look\", { chat = \"c1\" }",
    ] {
        refuses(asked);
    }
}

fn refuses(asked: &str) {
    let dir = tempfile::tempdir().unwrap();
    let entry = dir.path().join("app.luau");
    std::fs::write(
        &entry,
        "return ui.column { ui.text { id = \"slot\", \"host\" } }\n",
    )
    .unwrap();
    let script = dir.path().join("plugin.luau");
    std::fs::write(
        &script,
        format!(
            "local said = ui.state(\"said\", \"asking\")\n\
             local ok, call = pcall(function() return ui.call(\"plugin.{PLUGIN}.{asked}) end)\n\
             if ok then call:after(function() said:set(\"reached\") end, function() said:set(\"refused\") end) else said:set(\"refused\") end\n\
             ui.contribute {{ target = \"#slot\", after = ui.text {{ said }} }}\n"
        ),
    )
    .unwrap();
    let design = crate::ui_dir().join("app.luau");
    let mut app = TestApp::new(move |runtime| {
        let host = super::lend_design_system(ScriptHost::new(runtime, entry), &design);
        expose_surface(&host);
        crate::factory::install(&host);
        host.set_plugins(vec![zgx_script::Plugin {
            name: "other".into(),
            entry: script,
            grants: super::grants::capabilities(
                "other",
                &["ui.add".to_string(), "files.read".to_string()],
                &[],
                &[],
            ),
        }]);
        host
    });
    assert!(
        app.wait_until(|app| app.tree().contains("refused")),
        "{}",
        app.tree()
    );
}

fn keys(at: &str, words: &Json, out: &mut BTreeSet<String>) {
    match words.as_object() {
        Some(inner) => inner
            .iter()
            .for_each(|(key, words)| keys(&format!("{at}.{key}"), words, out)),
        None => {
            out.insert(at.to_string());
        }
    }
}

#[test]
fn every_language_has_the_same_words() {
    let read = |name: &str| {
        let text =
            std::fs::read_to_string(super::builtin_dir().join(PLUGIN).join("locales").join(name))
                .unwrap();
        let mut out = BTreeSet::new();
        keys("", &serde_json::from_str(&text).unwrap(), &mut out);
        out
    };
    assert_eq!(read("en.json"), read("zh-Hans.json"));
}

fn company(project: &Path) {
    let put =
        |name: &str, text: &str| std::fs::write(project.join("factory").join(name), text).unwrap();
    let role = |name: &str, more: &str| {
        format!("---\nname: {name}\ndoes: helps the others\nedits: yes\n{more}---\nDo it.\n")
    };
    let teams = [
        (
            "",
            "Engineering",
            "Every release just works",
            "shipped today",
            [("Nadia Ferri", "Engineering Lead"), ("", "")],
            vec!["Security", "Data", "Bug hunter"],
        ),
        (
            "departments/outbound/",
            "Outbound",
            "Ten good first notes a week",
            "first notes today",
            [
                ("Marco Leoni", "Head of Sales"),
                ("Irene Galli", "Account Manager"),
            ],
            vec![
                "Replies",
                "Follow-ups",
                "Demos",
                "Pricing",
                "Events",
                "Calls",
                "CRM",
            ],
        ),
        (
            "departments/support/",
            "Support desk",
            "Every customer hears back the same day",
            "answered today",
            [
                ("Sara Conti", "Head of Support"),
                ("Paolo Riva", "Onboarding Lead"),
            ],
            vec![
                "Chat",
                "Refunds",
                "Billing",
                "Help center",
                "Customer care",
                "Access",
                "Reports",
            ],
        ),
        (
            "departments/content/",
            "Content",
            "One page a week people read to the end",
            "pages ready today",
            [
                ("Elena Moro", "Head of Marketing"),
                ("Dario Neri", "Brand Designer"),
            ],
            vec!["Social", "Launches", "Finder"],
        ),
        (
            "departments/back-office/",
            "Back office",
            "The books match, every month",
            "papers matched today",
            [("Luca Serra", "Operations"), ("", "")],
            vec!["Invoices", "Deals", "Ops"],
        ),
    ];
    for (at, title, goal, today, people, more) in teams {
        let mut settings: Json = serde_json::from_str(
            &std::fs::read_to_string(project.join("factory").join(at).join("factory.json"))
                .unwrap(),
        )
        .unwrap();
        let people: Vec<Json> = people
            .iter()
            .enumerate()
            .filter(|(_, p)| !p.0.is_empty())
            .map(|(i, p)| json!({ "name": p.0, "title": p.1, "runs": i == 0 }))
            .collect();
        settings["people"] = json!(people);
        settings["title"] = json!(title);
        settings["goal"] = json!(goal);
        settings["words"]["today"] = json!(today);
        put(&format!("{at}factory.json"), &settings.to_string());
        for name in more {
            put(
                &format!("{at}roles/{}.md", name.to_lowercase().replace(' ', "-")),
                &role(name, ""),
            );
        }
    }
    put(
        "roles/second-look.md",
        &role("Second look", "harness: codex\n"),
    );
    put(
        "departments/back-office/roles/harbor.md",
        &role("Harbor", "harness: cursor\n"),
    );
}

#[test]
#[ignore = "run on purpose: writes pictures of the page"]
fn factory_pictures() {
    let out = PathBuf::from(std::env::var("AUDIT_OUT").expect("AUDIT_OUT: where the pictures go"));
    std::fs::create_dir_all(&out).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("atlas");
    std::fs::create_dir_all(&project).unwrap();
    talos_factory::create_starter(&project).unwrap();
    company(&project);
    std::fs::write(
        project.join("factory/memory.md"),
        "- Dates are day first\n- Never touch the payments page\n",
    )
    .unwrap();
    let mut desk = open(chats(), dir, "atlas", &project, json!({}));
    let end =
        |chat: &str, reply: &str| json!({ "chat": chat, "outcome": "completed", "reply": reply });
    let titles = [
        "Dark mode in the settings",
        "Search by date",
        "Export to CSV",
        "Faster start",
        "Fix the login on Safari",
    ];
    desk.enters();
    for (i, title) in [
        "Double reminders gone",
        "Shorter receipts",
        "A calmer first page",
        "Older browsers",
    ]
    .into_iter()
    .enumerate()
    {
        let n = i * 3;
        desk.adds(title);
        desk.waits_for("new_chat", n + 1);
        desk.tells(
            "turn.finished",
            end(&format!("c{}", n + 1), "[factory: next approve]"),
        );
        desk.sees("To Build");
        desk.app.frames(60);
        desk.app.click("role:button \"To Build\"");
        desk.waits_for("new_chat", n + 2);
        desk.tells(
            "turn.finished",
            end(&format!("c{}", n + 2), "[factory: next review]"),
        );
        desk.waits_for("new_chat", n + 3);
        desk.tells(
            "turn.finished",
            end(&format!("c{}", n + 3), "[factory: next accept]"),
        );
        desk.sees("Finish");
        desk.app.frames(60);
        desk.app.click("role:button \"Finish\"");
        desk.app.frames(60);
    }
    desk.adds(titles[0]);
    desk.waits_for("new_chat", 13);
    desk.tells(
        "turn.finished",
        end(
            "c13",
            "A switch under Appearance, off by default.\n[factory: next approve]",
        ),
    );
    desk.sees("Your turn");
    desk.app.frames(60);
    desk.app.click("role:button \"To Build\"");
    desk.waits_for("new_chat", 14);
    desk.tells("turn.finished", end("c14", "Done.\n[factory: next review]"));
    desk.waits_for("new_chat", 15);
    desk.adds(titles[1]);
    desk.waits_for("new_chat", 16);
    desk.tells(
        "turn.finished",
        end("c16", "Two dates, from and to.\n[factory: next approve]"),
    );
    desk.sees("To Build");
    desk.app.frames(60);
    desk.app.click("role:button \"To Build\"");
    desk.waits_for("new_chat", 17);
    desk.adds(titles[2]);
    desk.waits_for("new_chat", 18);
    desk.tells(
        "turn.finished",
        end(
            "c18",
            "[factory: ask Comma or semicolon between the columns?]",
        ),
    );
    desk.sees("Comma or semicolon");
    desk.adds(titles[3]);
    desk.waits_for("new_chat", 19);
    desk.adds(titles[4]);
    desk.adds_as("Version 2.4", "Release");
    desk.waits_for("new_chat", 20);
    desk.shows("c20", "Trying the export in the app", json!({ "kind": "web", "title": "app.atlas.test/members", "from": 1, "lines": ["Members                    Export", "", "Ana Ruiz                   Admin", "Jon Park                  Member", "Mia Chen                  Member", "Leo Grant                 Member", "Sam Carter                 Owner"] }));
    desk.shows("c15", "Trying it on a phone", json!({ "kind": "web", "title": "localhost:5173/settings", "from": 1, "lines": ["Appearance", "", "Theme            Dark", "Contrast         High", "Text size        Normal", "", "Saved on this computer"] }));
    desk.shows("c17", "Writing the search", json!({ "kind": "code", "title": "dates.ts", "from": 1, "lines": ["import { between } from './query'", "", "export async function byDate(from, to) {", "  const rows = await between(from, to)", "  if (!rows.length) return []", "", "  // newest first", "  return rows.sort(newest)"] }));
    desk.shows("c19", "Running 214 tests", json!({ "kind": "run", "title": "bun test startup", "from": 1, "lines": ["✓ opens the last project", "✓ loads the plugins later", "✓ keeps the window's size", "✓ starts without a network", "", "212 pass"] }));
    desk.app.click("factory-back");
    for (factory, first, second, reply, words) in [
        (
            "outbound",
            "Bakeries in Turin",
            "Hotels by the lake",
            "[factory: next write]",
            ["Writing the first note", "Finding hotels like Aurora"],
        ),
        (
            "support",
            "Export is empty",
            "Two seats more",
            "[factory: next answer]",
            ["Writing the answer", "Sorting 14 new requests"],
        ),
        (
            "content",
            "Why we test first",
            "A calmer inbox",
            "[factory: next write]",
            ["Drafting the first page", "Checking four numbers"],
        ),
        (
            "back-office",
            "November",
            "Travel",
            "[factory: next match]",
            ["Matching 31 invoices", "Filing the travel papers"],
        ),
    ] {
        desk.app.frames(60);
        desk.enters_at(factory);
        let made = desk.asked("new_chat").len();
        desk.adds(first);
        desk.waits_for("new_chat", made + 1);
        desk.tells("turn.finished", end(&format!("c{}", made + 1), reply));
        desk.waits_for("new_chat", made + 2);
        desk.adds(second);
        desk.waits_for("new_chat", made + 3);
        desk.shows(&format!("c{}", made + 2), words[0], Json::Null);
        desk.shows(&format!("c{}", made + 3), words[1], Json::Null);
        desk.app.frames(60);
        desk.app.click("factory-back");
    }
    desk.app.frames(60);
    desk.enters();
    desk.app.frames(400);
    let mut painter = Painter::new(&mut desk.app);
    painter.shoot(&mut desk.app, &out.join("factory.png"));
    desk.app.frames(30);
    painter.shoot(&mut desk.app, &out.join("factory.png"));
    desk.tells(
        "turn.finished",
        end("c19", "Load the plugins later.\n[factory: next approve]"),
    );
    film(&mut painter, &mut desk.app, &out, "a-fly", 75);
    desk.app.frames(120);
    desk.opens(titles[3]);
    desk.app.frames(90);
    painter.shoot(&mut desk.app, &out.join("task.png"));
    desk.app.click("role:button \"Close\"");
    desk.app.frames(60);
    desk.app.click("factory-back");
    film(&mut painter, &mut desk.app, &out, "b-back", 75);
    desk.app.frames(120);
    painter.shoot(&mut desk.app, &out.join("chart.png"));
    desk.app.click("factory-waiting");
    film(&mut painter, &mut desk.app, &out, "c-home", 70);
    painter.shoot(&mut desk.app, &out.join("home.png"));
    desk.app.click("factory-go-brain");
    desk.app.frames(60);
    desk.app.click("factory-go-chart");
    film(&mut painter, &mut desk.app, &out, "d-chart", 30);
    desk.app.click("factory-unit-main");
    film(&mut painter, &mut desk.app, &out, "e-in", 60);
    for (name, width) in [("beside", 1010.), ("beside-chart", 1010.)] {
        desk.app.ui.scene.borrow_mut().resize(width, SIZE.1);
        desk.app.frames(150);
        painter.shoot(&mut desk.app, &out.join(format!("{name}.png")));
        desk.app.click(if name == "beside" {
            "factory-back"
        } else {
            "factory-unit-main"
        });
    }
    desk.app.ui.scene.borrow_mut().resize(860., SIZE.1);
    desk.app.frames(150);
    painter.shoot(&mut desk.app, &out.join("narrow.png"));
    desk.app.ui.scene.borrow_mut().resize(SIZE.0, SIZE.1);
    desk.app.click("fixture-light");
    desk.app.frames(120);
    painter.shoot(&mut desk.app, &out.join("light-factory.png"));
    desk.app.click("factory-back");
    desk.app.frames(120);
    painter.shoot(&mut desk.app, &out.join("light-chart.png"));
    assert_eq!(desk.app.error(), None);
}

fn papers(project: &Path) {
    let put = |name: &str, text: &str| {
        let path = project.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    };
    put(
        "notes/launch-plan.md",
        "# Launch plan\n\nWe tell customers first, then everyone else.\n\n## The week before\nEach support answer is ready, the page is read twice.\n\n## The day\nOne message at nine, one person watching the inbox until six.\n",
    );
    put(
        "tables/hotels.csv",
        "Hotel,Lake,Rooms,Contact\nAurora,Garda,42,Front desk\nLa Riva,Como,18,Owner\nVilla Nori,Orta,12,Manager\nBelvedere,Garda,60,Front desk\nSan Rocco,Iseo,25,Owner\nLido,Maggiore,33,Manager\n",
    );
    put(
        "src/dates.ts",
        "import { between } from './query'\n\nexport async function byDate(from, to) {\n  const rows = await between(from, to)\n  if (!rows.length) return []\n  // newest first\n  return rows.sort(newest)\n}\n",
    );
    put(
        "notes/what-customers-ask.md",
        "# What customers ask\n\nSeven of ten want the export to open in a spreadsheet.\n\n## In their words\n\"I only need the dates and the totals.\"\n",
    );
    put(
        "tables/november.csv",
        "Paper,Amount,Matched\nRent,1200.00,yes\nHosting,86.40,yes\nTravel,212.10,no\nPrinter,49.90,yes\n",
    );
    put(
        "src/settings.tsx",
        "export function Appearance() {\n  const [dark, setDark] = useTheme()\n  return (\n    <Row label=\"Dark mode\">\n      <Switch on={dark} onChange={setDark} />\n    </Row>\n  )\n}\n",
    );
    put(
        "factory/brain/business.md",
        "- We sell by the month, never by the hour\n- Small companies, up to fifty people\n",
    );
    put(
        "factory/brain/customers.md",
        "- Most of them write on Monday morning\n- They want dates and totals, not charts\n- Nobody reads an answer longer than ten lines\n",
    );
    put(
        "factory/brain/voice.md",
        "- Short sentences, no jargon\n- We say sorry once, then what we do about it\n",
    );
    put(
        "factory/brain/review.md",
        "- The export opens in a spreadsheet only with semicolons\n- Papers arrive after the 25th\n",
    );
}

#[test]
#[ignore = "run on purpose: writes pictures of the other pages"]
fn factory_page_pictures() {
    let out = PathBuf::from(std::env::var("AUDIT_OUT").expect("AUDIT_OUT: where the pictures go"));
    std::fs::create_dir_all(&out).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("atlas");
    std::fs::create_dir_all(&project).unwrap();
    talos_factory::create_starter(&project).unwrap();
    company(&project);
    papers(&project);
    std::fs::write(
        project.join("factory/memory.md"),
        "- Dates are day first\n- Never touch the payments page\n",
    )
    .unwrap();
    let mut desk = open(chats(), dir, "atlas", &project, json!({}));
    desk.goes("agents");
    let mut sent = 0;
    for (id, name, text, talk, made) in [
        (
            "builder",
            "Builder",
            "Add a dark mode to the settings",
            json!([{ "from": "person", "text": "Add a dark mode to the settings" }, { "from": "steps", "n": 31 }, { "from": "agent", "text": "It is under **Appearance**, off by default. I tried it on a phone too." }]),
            json!(["src/settings.tsx", "src/dates.ts"]),
        ),
        (
            "invoices",
            "Invoices",
            "How is November?",
            json!([{ "from": "person", "text": "How is November?" }, { "from": "steps", "n": 9 }, { "from": "agent", "text": "Three papers of four match. Travel is missing its receipt." }]),
            json!(["tables/november.csv"]),
        ),
        (
            "lists",
            "Lists",
            "Hotels by a lake, please",
            json!([{ "from": "person", "text": "Hotels by a lake, please" }, { "from": "steps", "n": 22 }, { "from": "agent", "text": "Six hotels, each with who answers the phone." }]),
            json!(["tables/hotels.csv"]),
        ),
        (
            "planner",
            "Planner",
            "What should we do before the launch?",
            json!([
                { "from": "person", "text": "What should we do before the launch?" },
                { "from": "steps", "n": 14 },
                { "from": "agent", "text": "Three things, in this order:\n\n1. Tell customers first, one message at nine.\n2. Have every support answer ready.\n3. Keep one person on the inbox until six.\n\nThe plan is in `notes/launch-plan.md`." },
                { "from": "person", "text": "Good. What do customers ask most?" },
                { "from": "steps", "n": 6 },
                { "from": "agent", "text": "The export. Seven of ten want to open it in a spreadsheet, so I would fix the separator before the launch." },
            ]),
            json!(["notes/what-customers-ask.md", "notes/launch-plan.md"]),
        ),
    ] {
        desk.app.fill("role:textbox \"Search\"", name);
        desk.app.frames(30);
        desk.app.click(&format!("factory-found-agent-{id}"));
        desk.app.frames(60);
        desk.says(name, text);
        sent += 1;
        desk.waits_for("new_chat", sent);
        let reply = talk.as_array().unwrap().last().unwrap()["text"]
            .as_str()
            .unwrap()
            .to_string();
        desk.ends(&format!("c{sent}"), talk, made, &reply);
        desk.app.frames(80);
    }
    let mut painter = Painter::new(&mut desk.app);
    desk.app.frames(200);
    painter.shoot(&mut desk.app, &out.join("agents.png"));
    desk.app.frames(60);
    painter.shoot(&mut desk.app, &out.join("agents.png"));
    for (tab, name) in [
        ("files", "agents-files"),
        ("plans", "agents-plans"),
        ("memory", "agents-memory"),
    ] {
        desk.app.click(&format!("factory-panel-{tab}"));
        desk.app.frames(80);
        if tab == "plans" {
            desk.app.fill(
                "role:textbox \"What to do\"",
                "Read the new requests and say what is worth doing",
            );
            desk.app.frames(5);
            desk.app.click("role:button \"Add to the schedule\"");
            desk.app.frames(80);
        }
        painter.shoot(&mut desk.app, &out.join(format!("{name}.png")));
    }
    desk.app.click("factory-hire");
    desk.app.frames(60);
    desk.app.click("role:button \"Month in numbers\"");
    desk.app.frames(60);
    painter.shoot(&mut desk.app, &out.join("hire.png"));
    desk.app.click("role:button \"Not now\"");
    desk.app.frames(60);
    desk.goes("brain");
    desk.app.frames(80);
    painter.shoot(&mut desk.app, &out.join("brain.png"));
    for area in ["customers", "playbooks", "review", "people"] {
        desk.app.click(&format!("factory-area-{area}"));
        desk.app.frames(80);
        painter.shoot(&mut desk.app, &out.join(format!("brain-{area}.png")));
    }
    desk.goes("artifacts");
    desk.app.frames(120);
    painter.shoot(&mut desk.app, &out.join("artifacts.png"));
    desk.app.click("role:radio \"List\"");
    desk.app.frames(80);
    painter.shoot(&mut desk.app, &out.join("artifacts-list.png"));
    desk.app.click("role:button \"launch-plan.md\"");
    desk.app.frames(80);
    painter.shoot(&mut desk.app, &out.join("artifacts-file.png"));
    desk.goes("market");
    desk.app.frames(80);
    painter.shoot(&mut desk.app, &out.join("market.png"));
    desk.app.click("role:tab \"Making things\"");
    desk.app.frames(80);
    painter.shoot(&mut desk.app, &out.join("market-making.png"));
    for place in ["settings", "report"] {
        desk.goes(place);
        desk.app.frames(60);
        painter.shoot(&mut desk.app, &out.join(format!("{place}.png")));
    }
    desk.app.ui.scene.borrow_mut().resize(860., SIZE.1);
    for place in ["agents", "brain", "artifacts", "market"] {
        desk.goes(place);
        desk.app.frames(120);
        painter.shoot(&mut desk.app, &out.join(format!("narrow-{place}.png")));
    }
    desk.app.ui.scene.borrow_mut().resize(SIZE.0, SIZE.1);
    desk.app.click("fixture-light");
    for place in ["agents", "brain", "artifacts", "market"] {
        desk.goes(place);
        desk.app.frames(120);
        painter.shoot(&mut desk.app, &out.join(format!("light-{place}.png")));
    }
    assert_eq!(desk.app.error(), None);
}

fn film(painter: &mut Painter, app: &mut TestApp, out: &Path, part: &str, count: usize) {
    for i in 0..count {
        app.frames(2);
        painter.shoot(app, &out.join(format!("{part}-{i:03}.png")));
    }
}

struct Painter {
    gpu: zgx_gpu::GpuRenderer,
    size: (u32, u32),
}

impl Painter {
    fn new(app: &mut TestApp) -> Self {
        let scale = 1.5;
        let size = ((SIZE.0 * scale) as u32, (SIZE.1 * scale) as u32);
        let mut gpu = zgx_gpu::GpuRenderer::new(size.0, size.1).expect("a GPU");
        gpu.set_scale_factor(scale);
        for font in crate::fonts() {
            font.unwrap().install(&mut gpu.text_system().borrow_mut());
        }
        gpu.install_text(&mut app.ui.scene.borrow_mut());
        app.ui.refresh_text_geometry();
        app.frames(60);
        Self { gpu, size }
    }

    fn shoot(&mut self, app: &mut TestApp, path: &Path) {
        app.ui.prepare_frame();
        let _ = app.ui.scene.borrow_mut().flush();
        let all = [zgx::scene::Rect {
            x: 0.,
            y: 0.,
            width: SIZE.0,
            height: SIZE.1,
        }];
        self.gpu.render(&app.ui.scene.borrow(), &all).unwrap();
        let mut rgba = self.gpu.readback().unwrap();
        for px in rgba.chunks_exact_mut(4) {
            let a = px[3] as u32;
            for c in &mut px[..3] {
                *c = (*c as u32 + 29 * (255 - a) / 255).min(255) as u8;
            }
            px[3] = 255;
        }
        let mut encoder = png::Encoder::new(
            std::fs::File::create(path).unwrap(),
            self.size.0,
            self.size.1,
        );
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .unwrap()
            .write_image_data(&rgba)
            .unwrap();
    }
}
