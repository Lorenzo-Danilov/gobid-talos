use std::io::{BufRead, BufReader, Read};
use std::time::Duration;

use serde_json::Value;

use crate::enterprise::Enterprise;
use crate::error::{Error, Result, incomplete};

const SILENCE: Duration = Duration::from_secs(60);
const RETRY: Duration = Duration::from_secs(1);

type Lines = BufReader<Box<dyn Read + Send + Sync>>;

pub struct Follow {
    talos: Enterprise,
    project: String,
    chat: String,
    last: Option<String>,
    lines: Option<Lines>,
    over: bool,
}

impl Follow {
    pub(crate) fn new(talos: Enterprise, project: &str, chat: &str, after: Option<&str>) -> Self {
        Self {
            talos,
            project: project.into(),
            chat: chat.into(),
            last: after.map(Into::into),
            lines: None,
            over: false,
        }
    }

    fn open(&self) -> Result<Lines> {
        let request = self
            .talos
            .agent(SILENCE)
            .get(&self.talos.url("/memory/stream"))
            .query("project", &self.project)
            .query("chat", &self.chat);
        let request = match &self.last {
            Some(last) => request.query("after", last),
            None => request,
        };
        Ok(BufReader::new(
            self.talos.open(request, None)?.into_reader(),
        ))
    }

    fn read(lines: &mut Lines) -> Option<Result<Value>> {
        let (mut problem, mut line) = (false, String::new());
        loop {
            line.clear();
            if !matches!(lines.read_line(&mut line), Ok(1..)) {
                return None;
            }
            let text = line.trim_end();
            if let Some(kind) = text.strip_prefix("event: ") {
                problem = kind == "problem";
            } else if let Some(data) = text.strip_prefix("data: ") {
                let told: Result<Value> = serde_json::from_str(data).map_err(|_| incomplete());
                return Some(told.and_then(|told| match told["error"].as_str() {
                    Some(why) if problem => Err(Error::new("STREAM", why)),
                    _ => Ok(told),
                }));
            }
        }
    }
}

impl Iterator for Follow {
    type Item = Result<Value>;

    fn next(&mut self) -> Option<Self::Item> {
        while !self.over {
            if self.lines.is_none() {
                match self.open() {
                    Ok(lines) => self.lines = Some(lines),
                    Err(error) if error.code() == Some("OFFLINE") => {}
                    Err(error) => {
                        self.over = true;
                        return Some(Err(error));
                    }
                }
            }
            match self.lines.as_mut().and_then(Self::read) {
                Some(Ok(event)) => {
                    self.last = event["id"].as_str().map(Into::into).or(self.last.take());
                    return Some(Ok(event));
                }
                Some(Err(error)) => {
                    self.over = true;
                    return Some(Err(error));
                }
                None => {
                    self.lines = None;
                    std::thread::sleep(RETRY);
                }
            }
        }
        None
    }
}
