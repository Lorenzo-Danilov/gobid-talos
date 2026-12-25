use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    rc::Rc,
};

use zgx::{
    reactive::{Effect, Runtime},
    widgets::{Ui, WeakUi},
};
use zgx_desktop::{WindowContext, WindowFactory, WindowHandle, WindowOptions};
use zgx_script::{ScriptHost, Value, Window, WindowExtras};

use crate::{menu_bar, plugins};

thread_local! {
    static FRONT: RefCell<Option<WeakUi>> = const { RefCell::new(None) };
}

#[derive(Clone)]
pub struct Focused(WeakUi);

impl Focused {
    pub fn or(main: WeakUi) -> Self {
        Focused(main)
    }

    pub fn upgrade(&self) -> Option<Ui> {
        let front = FRONT.with(|front| front.borrow().as_ref().and_then(WeakUi::upgrade));
        front.or_else(|| self.0.upgrade())
    }
}

fn set_front(ui: Option<WeakUi>) {
    FRONT.with(|front| *front.borrow_mut() = ui);
}

pub trait Shown {
    fn close(&self);
    fn raise(&self);
    fn set_title(&self, title: &str);
    fn is_closed(&self) -> bool;
}

impl Shown for WindowHandle {
    fn close(&self) {
        WindowHandle::close(self);
    }
    fn raise(&self) {
        self.set_minimized(false);
        self.request_focus();
    }
    fn set_title(&self, title: &str) {
        WindowHandle::set_title(self, title);
    }
    fn is_closed(&self) -> bool {
        WindowHandle::is_closed(self)
    }
}

pub trait Place {
    fn open(&self, options: WindowOptions, window: &Window) -> Rc<dyn Shown>;
}

struct Desktop {
    windows: WindowFactory,
    host: ScriptHost,
    inspect: bool,
}

impl Place for Desktop {
    fn open(&self, options: WindowOptions, window: &Window) -> Rc<dyn Shown> {
        let (host, window, inspect) = (self.host.clone(), window.clone(), self.inspect);
        Rc::new(self.windows.open(options, move |cx| mount(cx, &host, &window, inspect)))
    }
}

pub fn chat_of(window: &str) -> &str {
    window.split_once(':').map_or(window, |(_, chat)| chat)
}

fn options(window: &Window, limits: zgx_script::WindowSizeLimits, extras: &WindowExtras) -> WindowOptions {
    WindowOptions {
        title: window.title.clone(),
        width: window.width,
        height: window.height,
        min_size: limits.0,
        max_size: limits.1,
        frame_autosave: window.frame_autosave.clone(),
        under_pointer: extras.under_pointer,
        tabbing: zgx_desktop::Tabbing::Disallowed,
        ..WindowOptions::default()
    }
}

pub struct ChatWindows {
    place: Box<dyn Place>,
    open: RefCell<HashMap<String, Rc<dyn Shown>>>,
}

impl ChatWindows {
    pub fn new(place: impl Place + 'static) -> Rc<Self> {
        Rc::new(ChatWindows { place: Box::new(place), open: RefCell::default() })
    }

    pub fn follow(self: &Rc<Self>, runtime: &Runtime, host: &ScriptHost) -> Effect {
        let (me, list, host, within) = (self.clone(), host.windows(), host.clone(), runtime.clone());
        runtime.effect(move || {
            let declared = list.get();
            let wanted: Vec<&Window> = declared.iter().filter(|window| window.open.get().truthy()).collect();
            within.untracked(|| me.show(&wanted, &host));
        })
    }

    fn show(&self, wanted: &[&Window], host: &ScriptHost) {
        let gone: Vec<Rc<dyn Shown>> = {
            let mut open = self.open.borrow_mut();
            let ids: Vec<String> = open.keys().filter(|id| !wanted.iter().any(|window| window.id == **id)).cloned().collect();
            ids.iter().filter_map(|id| open.remove(id)).collect()
        };
        for window in gone {
            window.close();
        }
        for window in wanted {
            if self.open.borrow().get(&window.id).is_some_and(|shown| !shown.is_closed()) {
                continue;
            }
            let options = options(window, host.window_size_limits(&window.id), &host.window_extras(&window.id));
            let shown = self.place.open(options, window);
            self.open.borrow_mut().insert(window.id.clone(), shown);
        }
    }

    fn of(&self, chat: &str) -> Option<Rc<dyn Shown>> {
        self.open.borrow().iter().find(|(id, _)| chat_of(id) == chat).map(|(_, shown)| shown.clone())
    }

    pub fn close_all(&self) {
        let all: Vec<Rc<dyn Shown>> = self.open.borrow_mut().drain().map(|(_, shown)| shown).collect();
        for window in all {
            window.close();
        }
    }

    pub fn answer(self: &Rc<Self>, host: &ScriptHost) {
        let me = Rc::downgrade(self);
        host.action("chat_window.raise", move |chat| {
            if let (Some(me), Value::Str(chat)) = (me.upgrade(), chat)
                && let Some(shown) = me.of(&chat)
            {
                shown.raise();
            }
        });
        let me = Rc::downgrade(self);
        host.action("chat_window.title", move |said| {
            if let (Some(me), Some(Value::Str(chat)), Some(Value::Str(title))) = (me.upgrade(), said.field("id"), said.field("title"))
                && let Some(shown) = me.of(chat)
            {
                shown.set_title(title);
            }
        });
    }
}

pub fn install(cx: &mut WindowContext, host: &ScriptHost, inspect: bool) {
    let windows = ChatWindows::new(Desktop { windows: cx.windows.clone(), host: host.clone(), inspect });
    windows.answer(host);
    let main = cx.window.clone();
    host.action("chat_window.raise_main", move |_| Shown::raise(&main));
    let follow = windows.follow(&cx.ui.runtime, host);
    let active = cx.ui.observe_window_active();
    let front = cx.ui.runtime.effect(move || {
        if active.get() {
            set_front(None);
        }
    });
    cx.on_closed(move || {
        drop((follow, front));
        windows.close_all();
    });
}

fn mount(cx: &mut WindowContext, host: &ScriptHost, window: &Window, inspect: bool) {
    let asked = Rc::new(Cell::new(false));
    let asking = asked.clone();
    cx.on_close_requested(move || {
        asking.set(true);
        true
    });
    let own = host.window_extras(&window.id).state;
    let (active, shown, viewport, ui) = (cx.ui.observe_window_active(), cx.ui.observe_shown(), cx.viewport.clone(), cx.ui.downgrade());
    let follow = cx.ui.runtime.effect(move || {
        let is_active = active.get();
        if is_active {
            set_front(Some(ui.clone()));
        }
        let Some(own) = &own else { return };
        let (width, height) = viewport.get();
        for (state, now) in [
            (&own.active, Value::Bool(is_active)),
            (&own.shown, Value::Bool(shown.get())),
            (&own.size, zgx_script::window_size_value(width, height)),
        ] {
            if state.with_untracked(|was| *was != now) {
                state.set(now);
            }
        }
    });
    let commands = host.shared("chat_windows.asked", Value::Nil);
    let chat = chat_of(&window.id).to_string();
    cx.on_menu_action(move |action| {
        if action.0.starts_with(menu_bar::HOST_COMMANDS) {
            plugins::host_command(&action.0);
            return;
        }
        let before = commands.signal().with_untracked(|asked| asked.field("seq").and_then(Value::as_f64));
        commands.set(asked_for(&chat, &action.0, before.unwrap_or(0.) + 1.));
    });
    let handle = cx.render(host.window_view(&window.id));
    if inspect {
        let session = zgx_script::inspect::Session::new(&cx.ui, handle, host, Some(cx.inspector.clone()));
        zgx_script::inspect::register_window(&window.id, &window.title, session);
    }
    let (id, open, mine) = (window.id.clone(), window.open.clone(), cx.ui.downgrade());
    cx.on_closed(move || {
        drop(follow);
        if FRONT.with(|front| front.borrow().as_ref().is_some_and(|front| same(front, &mine))) {
            set_front(None);
        }
        zgx_script::inspect::forget_window(&id);
        if asked.get() && open.with_untracked(Value::truthy) {
            open.set(Value::Bool(false));
        }
    });
}

pub fn asked_for(chat: &str, command: &str, count: f64) -> Value {
    Value::record([("chat", Value::from(chat)), ("command", Value::from(command)), ("seq", Value::from(count))])
}

fn same(a: &WeakUi, b: &WeakUi) -> bool {
    match (a.upgrade(), b.upgrade()) {
        (Some(a), Some(b)) => Rc::ptr_eq(&a.scene, &b.scene),
        _ => true,
    }
}
