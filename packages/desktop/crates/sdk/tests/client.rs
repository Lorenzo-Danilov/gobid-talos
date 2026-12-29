use std::path::Path;
use std::sync::mpsc::channel;
use std::time::Duration;

use talos_sdk::{
    Ask, Image, Options, Permission, ProgramTool, Server, StepState, StepTarget, Talos, ToolAnswer,
    Value, json,
};

fn options(mode: &str) -> Options {
    Options {
        command: vec![env!("CARGO_BIN_EXE_talos-sdk-fixture").into(), mode.into()],
        ..Options::default()
    }
}

fn logged(mode: &str, log: &Path) -> Options {
    let mut options = options(mode);
    let path = log.to_string_lossy().into_owned();
    options.env.insert("FIXTURE_LOG".into(), Some(path));
    options
}

fn heard(log: &Path) -> Vec<Value> {
    let text = std::fs::read_to_string(log).unwrap();
    text.lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

fn told(options: Options, text: &str) -> Value {
    let answer = Talos::start(options).unwrap().ask(text).unwrap();
    serde_json::from_str(&answer.text).unwrap()
}

#[test]
fn the_answer_is_what_is_said_after_the_last_tool() {
    let mut seen = Vec::new();
    let talos = Talos::start(options("chat")).unwrap();
    let ask = Ask {
        schema: Some(json!({ "type": "object" })),
        on_event: Some(Box::new(|event| seen.push(event["type"].clone()))),
        ..Ask::default()
    };
    let answer = talos.ask_with("hello", ask).unwrap();
    assert_eq!(answer.text, "All good.");
    assert_eq!(answer.value, Some(json!({ "price": 12 })));
    let usage = answer.usage.unwrap();
    assert_eq!((usage.input_tokens, usage.cost_usd), (20, 0.5));
    assert_eq!(seen.last(), Some(&json!("done")));
    assert_eq!(talos.chat_id().unwrap(), "chat-1");
}

#[test]
fn an_answer_without_the_shape_asked_for_is_a_problem() {
    let ask = Ask {
        schema: Some(json!({})),
        ..Ask::default()
    };
    let talos = Talos::start(options("chat")).unwrap();
    let error = talos.ask_with("no schema", ask).unwrap_err();
    assert_eq!(error.code(), Some("PROTOCOL"));
}

#[test]
fn choices_become_arguments_and_keys_stay_out() {
    let folder = tempfile::tempdir().unwrap();
    let log = folder.path().join("log");
    let mut options = logged("chat", &log);
    options
        .env
        .insert("TALOS_BACKEND_MANAGE_TOKEN".into(), Some("secret".into()));
    options.model = Some("lmstudio/one".into());
    options.tools = Some(vec!["read_file".into(), "grep".into()]);
    options.resume = Some("chat-1".into());
    options.fork = true;
    options.max_turns = Some(3);
    drop(Talos::start(options).unwrap());
    let first = &heard(&log)[0];
    assert_eq!(first["private"], false);
    assert_eq!(
        first["arguments"],
        json!([
            "--rpc",
            "--model",
            "lmstudio/one",
            "--tools",
            "read_file,grep",
            "--session-id",
            "chat-1",
            "--max-turns",
            "3",
            "--fork"
        ])
    );
    let alone = Options {
        fork: true,
        ..Options::default()
    };
    assert_eq!(Talos::start(alone).err().unwrap().code(), Some("OPTIONS"));
}

#[test]
fn nobody_to_ask_means_no() {
    let log = tempfile::tempdir().unwrap();
    let log = log.path().join("log");
    assert_eq!(told(logged("chat", &log), "permission")["allow"], false);
    assert!(heard(&log).iter().all(|line| line["type"] != "configure"));
    assert_eq!(told(options("chat"), "tool")["allow"], false);
    assert_eq!(told(options("chat"), "function")["isError"], true);
    assert_eq!(told(options("chat"), "question")["value"], Value::Null);
}

#[test]
fn the_program_decides() {
    let mut asked = options("chat");
    asked.on_permission = Some(Box::new(|action, detail| {
        assert_eq!((action, detail), ("write_file", "a.txt"));
        Permission::DenyBecause("not today".into())
    }));
    asked.on_tool = Some(Box::new(|name, input| {
        assert_eq!((name, &input["command"]), ("bash", &json!("ls")));
        ToolAnswer::Change(json!({ "command": "ls -a" }))
    }));
    asked.on_question = Some(Box::new(|question| question.options.last().cloned()));
    asked.program_tools = vec![ProgramTool {
        name: "price".into(),
        description: "Says the price".into(),
        input_schema: json!({ "type": "object" }),
        run: Box::new(|input| Ok(json!({ "of": input["of"], "euro": 1200 }))),
    }];
    let talos = Talos::start(asked).unwrap();
    let told =
        |text: &str| -> Value { serde_json::from_str(&talos.ask(text).unwrap().text).unwrap() };
    let permission = told("permission");
    assert_eq!(
        (&permission["allow"], &permission["note"]),
        (&json!(false), &json!("not today"))
    );
    let tool = told("tool");
    assert_eq!(
        (&tool["allow"], &tool["input"]["command"]),
        (&json!(true), &json!("ls -a"))
    );
    let output: Value = serde_json::from_str(told("function")["output"].as_str().unwrap()).unwrap();
    assert_eq!(output, json!({ "of": "tractor", "euro": 1200 }));
    assert_eq!(told("question")["value"], 1);
}

#[test]
fn a_check_that_breaks_says_no_and_is_not_hidden() {
    let folder = tempfile::tempdir().unwrap();
    let log = folder.path().join("log");
    let mut broken = logged("chat", &log);
    broken.on_tool = Some(Box::new(|_, _| panic!("the check broke")));
    let talos = Talos::start(broken).unwrap();
    let ended = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| talos.ask("tool")));
    assert!(ended.is_err());
    drop(talos);
    let answers = heard(&log);
    let answer = answers
        .iter()
        .find(|line| line["type"] == "tool_guard_answer")
        .unwrap();
    assert_eq!(answer["allow"], false);
}

#[test]
fn a_turn_that_takes_too_long_is_stopped() {
    let folder = tempfile::tempdir().unwrap();
    let log = folder.path().join("log");
    let mut slow = logged("chat", &log);
    slow.timeout = Duration::from_millis(300);
    let talos = Talos::start(slow).unwrap();
    assert_eq!(talos.ask("wait").unwrap_err().code(), Some("TIMEOUT"));
    drop(talos);
    let lines = heard(&log);
    let asked = lines.iter().find(|line| line["type"] == "prompt").unwrap();
    let stopped = lines.iter().find(|line| line["type"] == "abort").unwrap();
    assert_eq!(stopped["target"], asked["id"]);
}

#[test]
fn work_is_interrupted_from_another_thread() {
    let folder = tempfile::tempdir().unwrap();
    let log = folder.path().join("log");
    let talos = Talos::start(logged("chat", &log)).unwrap();
    std::thread::scope(|scope| {
        let asking = scope.spawn(|| talos.ask("wait"));
        while !heard(&log).iter().any(|line| line["type"] == "prompt") {
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(50));
        talos.interrupt().unwrap();
        let error = asking.join().unwrap().unwrap_err();
        assert_eq!(error.code(), Some("RPC_ABORTED"));
    });
    assert_eq!(
        talos.interrupt().unwrap_err().code(),
        Some("RPC_NOT_RUNNING")
    );
}

#[test]
fn every_way_to_fail_has_a_code() {
    let missing = Options {
        command: vec!["a-program-that-is-not-here".into()],
        ..Options::default()
    };
    assert_eq!(Talos::start(missing).err().unwrap().code(), Some("START"));
    assert_eq!(
        Talos::start(options("old")).err().unwrap().code(),
        Some("PROTOCOL")
    );
    let talos = Talos::start(options("broken")).unwrap();
    assert_eq!(talos.ask("hello").unwrap_err().code(), Some("PROTOCOL"));
    let talos = Talos::start(options("gone")).unwrap();
    let error = talos.ask("hello").unwrap_err();
    assert_eq!(error.code(), Some("CLOSED"));
    assert!(error.to_string().contains("the key is missing"), "{error}");
    assert_eq!(talos.ask("again").unwrap_err().code(), Some("CLOSED"));
    assert_eq!(
        Server::start(&options("chat")).err().unwrap().code(),
        Some("PROTOCOL")
    );
}

#[test]
fn what_nobody_asked_for_is_heard_too() {
    let (sender, heard) = channel();
    let mut loose = options("loose");
    loose.on_event = Some(Box::new(move |event| {
        sender.send(event["message"].clone()).unwrap()
    }));
    let _talos = Talos::start(loose).unwrap();
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), "hello");
}

#[test]
fn steps_and_pictures_travel_with_the_request() {
    let folder = tempfile::tempdir().unwrap();
    let (log, picture) = (folder.path().join("log"), folder.path().join("a.PNG"));
    std::fs::write(&picture, b"abc").unwrap();
    let talos = Talos::start(logged("chat", &log)).unwrap();
    let step = StepTarget {
        integration: "invoices".into(),
        run: talos.start_run("invoices").unwrap(),
        node: "read".into(),
    };
    let reported = talos
        .report_step(&step, StepState::Running, None, None)
        .unwrap();
    assert_eq!(reported, "step-1");
    let ask = |images| Ask {
        images,
        step: Some(step.clone()),
        ..Ask::default()
    };
    talos
        .ask_with("look", ask(vec![Image::File(picture)]))
        .unwrap();
    let text = ask(vec![Image::File("a.txt".into())]);
    assert_eq!(
        talos.ask_with("look", text).unwrap_err().code(),
        Some("IMAGE")
    );
    let lines = heard(&log);
    let asked = lines.iter().find(|line| line["type"] == "prompt").unwrap();
    assert_eq!(
        asked["images"],
        json!([{ "data": "YWJj", "mime": "image/png", "filename": "a.PNG" }])
    );
    assert_eq!(
        asked["step"],
        json!({ "integration": "invoices", "run": "run-1", "node": "read" })
    );
    assert_eq!(asked["literal"], true);
}
