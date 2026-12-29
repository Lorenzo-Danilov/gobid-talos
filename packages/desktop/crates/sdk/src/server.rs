use std::io::{BufRead, BufReader};
use std::process::ChildStdout;
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::time::Duration;

use serde_json::Value;

use crate::enterprise::Enterprise;
use crate::error::{Error, Result};
use crate::options::Options;
use crate::process::Process;

pub struct Server {
    process: Process,
    enterprise: Enterprise,
}

impl Server {
    pub fn start(options: &Options) -> Result<Self> {
        let token = token()?;
        let mut env = options.env.clone();
        env.insert("TALOS_BACKEND_HOST".into(), Some("127.0.0.1".into()));
        env.insert("TALOS_BACKEND_PORT".into(), Some("0".into()));
        let arguments = ["enterprise", "serve", "--with-parent"].map(Into::into);
        let secret = Some(("TALOS_BACKEND_MANAGE_TOKEN", token.as_str()));
        let (process, output) = Process::start(&options.command, &arguments, &env, secret)?;
        let opened = address(&process, output, options.start_timeout)
            .and_then(|address| Enterprise::new(&address, &token));
        match opened {
            Ok(enterprise) => Ok(Self {
                process,
                enterprise,
            }),
            Err(error) => {
                process.close();
                Err(error)
            }
        }
    }

    pub fn enterprise(&self) -> &Enterprise {
        &self.enterprise
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.process.close();
    }
}

fn token() -> Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes)
        .map_err(|error| Error::new("START", format!("Non riesco a creare la chiave: {error}")))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn address(process: &Process, output: ChildStdout, timeout: Duration) -> Result<String> {
    let (sender, first) = channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output)
            .lines()
            .map_while(std::io::Result::ok)
        {
            let _ = sender.send(line);
        }
    });
    let line = first.recv_timeout(timeout).map_err(|why| match why {
        RecvTimeoutError::Timeout => Error::new("TIMEOUT", "Talos non e' partito in tempo"),
        RecvTimeoutError::Disconnected => {
            Error::new("START", format!("Talos non parte: {}", process.problem()))
        }
    })?;
    let told: Value = serde_json::from_str(&line).unwrap_or_default();
    told["url"].as_str().map(Into::into).ok_or_else(|| {
        Error::new(
            "PROTOCOL",
            "Questa versione di Talos e' troppo vecchia: aggiorna con talos update",
        )
    })
}
