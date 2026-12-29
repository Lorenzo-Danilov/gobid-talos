use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{BufRead, BufReader};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::process::ChildStdout;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::options::Options;
use crate::process::{Process, lock};

pub(crate) struct Link {
    pub(crate) process: Process,
    pub(crate) options: Options,
    state: Mutex<State>,
    count: AtomicU64,
}

#[derive(Default)]
struct State {
    closed: bool,
    broken: bool,
    waiting: HashMap<String, Sender<Value>>,
}

struct Pending<'a> {
    link: &'a Link,
    id: String,
    settled: bool,
}

impl Drop for Pending<'_> {
    fn drop(&mut self) {
        lock(&self.link.state).waiting.remove(&self.id);
        if !self.settled {
            let abort =
                json!({ "id": format!("{}-abort", self.id), "type": "abort", "target": self.id });
            let _ = self.link.process.write(&abort.to_string());
        }
    }
}

impl Link {
    pub(crate) fn open(
        options: Options,
        arguments: &[OsString],
    ) -> Result<(Arc<Self>, JoinHandle<()>)> {
        let (process, output) =
            Process::start(&options.command, arguments, &options.environment(), None)?;
        let link = Arc::new(Self {
            process,
            options,
            state: Mutex::default(),
            count: AtomicU64::new(0),
        });
        let (outside, unasked) = channel();
        let (reading, answering) = (link.clone(), link.clone());
        std::thread::spawn(move || answering.hear(&unasked));
        let reader = std::thread::spawn(move || reading.read(output, &outside));
        Ok((link, reader))
    }

    pub(crate) fn next(&self, kind: &str) -> String {
        format!("{kind}-{}", self.count.fetch_add(1, Ordering::Relaxed) + 1)
    }

    pub(crate) fn request(
        &self,
        kind: &str,
        mut fields: Value,
        timeout: Duration,
        observe: &mut dyn FnMut(&Value),
    ) -> Result<()> {
        let id = self.next("rs");
        let (sender, events) = channel();
        {
            let mut state = lock(&self.state);
            if state.closed {
                drop(state);
                return Err(self.closed());
            }
            state.waiting.insert(id.clone(), sender);
        }
        let mut pending = Pending {
            link: self,
            id,
            settled: false,
        };
        fields["id"] = json!(pending.id);
        fields["type"] = json!(kind);
        let limit = Instant::now() + timeout;
        self.process
            .write(&fields.to_string())
            .map_err(|_| self.closed())?;
        loop {
            let event = match events.recv_timeout(limit.saturating_duration_since(Instant::now())) {
                Ok(event) => event,
                Err(RecvTimeoutError::Timeout) => {
                    return Err(Error::new("TIMEOUT", "Talos non ha finito in tempo"));
                }
                Err(RecvTimeoutError::Disconnected) => {
                    pending.settled = true;
                    return Err(self.closed());
                }
            };
            if self.answer(&event) {
                continue;
            }
            let name = event["type"].as_str().unwrap_or_default();
            pending.settled =
                matches!(name, "error" | "done") || kind == "abort" && name == "aborted";
            observe(&event);
            if name == "error" {
                return Err(Error::told(
                    event["message"].as_str(),
                    event["code"].as_str(),
                    "errore di Talos".into(),
                ));
            }
            if pending.settled {
                return Ok(());
            }
        }
    }

    fn read(&self, output: ChildStdout, outside: &Sender<(Value, bool)>) {
        for line in BufReader::new(output).split(b'\n') {
            let Ok(line) = line else { break };
            let parsed: Option<Value> = serde_json::from_slice(&line).ok();
            let Some(mut message) = parsed.filter(|message| message["event"].is_object()) else {
                if !line.trim_ascii_start().starts_with(b"{") {
                    continue;
                }
                lock(&self.state).broken = true;
                self.process.kill();
                break;
            };
            let event = message["event"].take();
            let owner = message["id"].as_str().unwrap_or_default();
            let waiting = lock(&self.state).waiting.get(owner).cloned();
            match waiting {
                Some(waiting) => drop(waiting.send(event)),
                None => drop(outside.send((event, message["id"].is_null()))),
            }
        }
        let mut state = lock(&self.state);
        state.closed = true;
        state.waiting.clear();
    }

    fn hear(&self, unasked: &Receiver<(Value, bool)>) {
        for (event, unowned) in unasked {
            let _ = catch_unwind(AssertUnwindSafe(|| {
                if !self.answer(&event)
                    && unowned
                    && let Some(on_event) = &self.options.on_event
                {
                    on_event(&event);
                }
            }));
        }
    }

    fn closed(&self) -> Error {
        if lock(&self.state).broken {
            return Error::new("PROTOCOL", "Talos ha mandato una risposta illeggibile");
        }
        let why = self.process.problem();
        let told = if why.is_empty() {
            "Talos si e' chiuso".into()
        } else {
            format!("Talos si e' chiuso: {why}")
        };
        Error::new("CLOSED", told)
    }
}
