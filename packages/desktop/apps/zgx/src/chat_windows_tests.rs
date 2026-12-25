use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};

use zgx_desktop::WindowOptions;
use zgx_script::{ScriptHost, Value, Window, testing::TestApp};

use crate::chat_windows::{ChatWindows, Focused, Place, Shown, asked_for, chat_of};

const APP: &str = r#"
local list = ui.persist("list", { { id = "a", slot = 1 } })
ui.windows(list, function(item)
    return {
        title = item.id,
        width = 700,
        height = 600,
        min_width = 420,
        min_height = 360,
        frame_autosave = "chat-" .. item.slot,
        under_pointer = item.grab,
        ui.text { item.id },
    }
end)
ui.command { id = "add", title = "Add", run = function() list:push({ id = "b", slot = 2, grab = { 12, 8 } }) end }
ui.command { id = "drop", title = "Drop", run = function() list:set({}) end }
ui.command { id = "raise", title = "Raise", run = function() ui.invoke("chat_window.raise", "a") end }
ui.command { id = "stranger", title = "Stranger", run = function() ui.invoke("chat_window.raise", "nobody") end }
ui.command { id = "name", title = "Name", run = function() ui.invoke("chat_window.title", { id = "a", title = "Renamed" }) end }
return ui.text { "main" }
"#;

#[derive(Default)]
struct Fake {
    closed: Cell<bool>,
    raised: Cell<usize>,
    title: RefCell<String>,
}

impl Shown for Fake {
    fn close(&self) {
        self.closed.set(true);
    }
    fn raise(&self) {
        self.raised.set(self.raised.get() + 1);
    }
    fn set_title(&self, title: &str) {
        *self.title.borrow_mut() = title.to_string();
    }
    fn is_closed(&self) -> bool {
        self.closed.get()
    }
}

type Opened = Rc<RefCell<Vec<(String, WindowOptions, Rc<Fake>)>>>;

struct Desk(Opened);

impl Place for Desk {
    fn open(&self, options: WindowOptions, window: &Window) -> Rc<dyn Shown> {
        let shown = Rc::new(Fake::default());
        self.0.borrow_mut().push((window.id.clone(), options, shown.clone()));
        shown
    }
}

struct Bench {
    app: TestApp,
    opened: Opened,
    windows: Rc<ChatWindows>,
    _follow: zgx::reactive::Effect,
}

fn bench() -> Bench {
    let opened = Opened::default();
    let app = TestApp::new(|runtime| ScriptHost::inline(runtime, "app", APP));
    let windows = ChatWindows::new(Desk(opened.clone()));
    windows.answer(&app.host);
    let follow = windows.follow(&app.ui.runtime, &app.host);
    app.settle();
    Bench { app, opened, windows, _follow: follow }
}

fn listed(app: &TestApp) -> usize {
    app.host.states().into_iter().find(|(name, _)| name == "list").map_or(0, |(_, list)| list.list().len())
}

#[test]
fn a_chat_listed_opens_in_a_window_with_what_the_script_asks_of_it() {
    let bench = bench();
    assert!(bench.app.host.run_command("add"));
    bench.app.settle();
    let opened = bench.opened.borrow();
    assert_eq!(opened.len(), 2);
    let (id, options, _) = &opened[0];
    assert_eq!(chat_of(id), "a");
    assert_eq!((options.width, options.height), (700., 600.));
    assert_eq!(options.min_size, Some((420., 360.)));
    assert_eq!(options.frame_autosave.as_deref(), Some("chat-1"));
    assert_eq!(options.under_pointer, None);
    let (id, options, _) = &opened[1];
    assert_eq!(chat_of(id), "b");
    assert_eq!(options.under_pointer, Some((12., 8.)));
}

#[test]
fn raising_and_naming_reach_the_window_of_that_chat_alone() {
    let bench = bench();
    bench.app.host.run_command("add");
    for command in ["raise", "stranger", "name"] {
        assert!(bench.app.host.run_command(command));
    }
    bench.app.settle();
    let opened = bench.opened.borrow();
    assert_eq!((opened[0].2.raised.get(), opened[1].2.raised.get()), (1, 0));
    assert_eq!(*opened[0].2.title.borrow(), "Renamed");
    assert_eq!(*opened[1].2.title.borrow(), "");
}

#[test]
fn a_chat_let_go_closes_its_window() {
    let bench = bench();
    bench.app.host.run_command("drop");
    bench.app.settle();
    assert!(bench.opened.borrow()[0].2.closed.get());
}

#[test]
fn the_app_going_away_closes_the_windows_and_keeps_the_list_to_reopen() {
    let bench = bench();
    bench.windows.close_all();
    bench.app.settle();
    assert!(bench.opened.borrow()[0].2.closed.get());
    assert_eq!(listed(&bench.app), 1);
    assert_eq!(bench.opened.borrow().len(), 1);
}

#[test]
fn a_command_names_the_chat_it_was_chosen_in() {
    let asked = asked_for("a:b", "shell.close", 3.);
    assert_eq!(asked.field("chat"), Some(&Value::from("a:b")));
    assert_eq!(asked.field("command"), Some(&Value::from("shell.close")));
    assert_eq!(chat_of("windows0:a:b"), "a:b");
}

#[test]
fn with_no_chat_window_in_front_the_main_window_is_the_one_acted_on() {
    let bench = bench();
    let focused = Focused::or(bench.app.ui.downgrade());
    assert!(focused.upgrade().is_some_and(|ui| Rc::ptr_eq(&ui.scene, &bench.app.ui.scene)));
}
