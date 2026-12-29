use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use crate::error::{Error, Result};

const PRIVATE: [&str; 3] = [
    "TALOS_BACKEND_ADMIN_TOKEN",
    "TALOS_BACKEND_MANAGE_TOKEN",
    "TALOS_DASHBOARD_SOURCES",
];
const KEPT: usize = 2_000;
const CLOSE: Duration = Duration::from_secs(10);
const SETTLE: Duration = Duration::from_secs(2);
const PAUSE: Duration = Duration::from_millis(10);

pub(crate) type Env = BTreeMap<String, Option<String>>;

pub(crate) fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) struct Process {
    child: Mutex<Child>,
    input: Mutex<Option<ChildStdin>>,
    errors: Arc<Mutex<Vec<u8>>>,
    listener: JoinHandle<()>,
}

impl Process {
    pub(crate) fn start(
        command: &[String],
        arguments: &[OsString],
        env: &Env,
        secret: Option<(&str, &str)>,
    ) -> Result<(Self, ChildStdout)> {
        let given = command.first().map_or("talos", String::as_str);
        let path = match env.get("PATH") {
            Some(path) => path.as_ref().map(OsString::from),
            None => std::env::var_os("PATH"),
        };
        let mut talos = Command::new(find(given, path.as_deref(), command.is_empty()));
        talos.args(command.iter().skip(1)).args(arguments);
        for (name, value) in env {
            match value {
                Some(value) => talos.env(name, value),
                None => talos.env_remove(name),
            };
        }
        for name in PRIVATE {
            talos.env_remove(name);
        }
        if let Some((name, value)) = secret {
            talos.env(name, value);
        }
        quiet(&mut talos);
        let mut child = talos
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| Error::new("START", format!("Talos non parte: {error}")))?;
        let (Some(input), Some(output), Some(problems)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err(Error::new("START", "Talos non parte"));
        };
        let errors = Arc::new(Mutex::new(Vec::new()));
        let kept = errors.clone();
        let process = Self {
            child: Mutex::new(child),
            input: Mutex::new(Some(input)),
            errors,
            listener: std::thread::spawn(move || keep(problems, &kept)),
        };
        Ok((process, output))
    }

    pub(crate) fn write(&self, line: &str) -> std::io::Result<()> {
        let mut input = lock(&self.input);
        let input = input
            .as_mut()
            .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::BrokenPipe))?;
        input.write_all(line.as_bytes())?;
        input.write_all(b"\n")?;
        input.flush()
    }

    pub(crate) fn kill(&self) {
        let _ = lock(&self.child).kill();
    }

    pub(crate) fn close(&self) {
        lock(&self.input).take();
        if !self.ended(CLOSE) {
            self.kill();
            let _ = lock(&self.child).wait();
        }
    }

    pub(crate) fn problem(&self) -> String {
        let limit = Instant::now() + SETTLE;
        if self.ended(SETTLE) {
            while !self.listener.is_finished() && Instant::now() < limit {
                std::thread::sleep(PAUSE);
            }
        }
        String::from_utf8_lossy(&lock(&self.errors))
            .trim()
            .to_owned()
    }

    fn ended(&self, within: Duration) -> bool {
        let limit = Instant::now() + within;
        loop {
            if !matches!(lock(&self.child).try_wait(), Ok(None)) {
                return true;
            }
            if Instant::now() >= limit {
                return false;
            }
            std::thread::sleep(PAUSE);
        }
    }
}

fn keep(mut problems: ChildStderr, kept: &Mutex<Vec<u8>>) {
    let mut chunk = [0; 4_096];
    while let Ok(read @ 1..) = problems.read(&mut chunk) {
        let mut kept = lock(kept);
        kept.extend_from_slice(&chunk[..read]);
        let extra = kept.len().saturating_sub(KEPT);
        kept.drain(..extra);
    }
}

fn find(name: &str, path: Option<&OsStr>, usual: bool) -> PathBuf {
    if Path::new(name).components().count() > 1 {
        return name.into();
    }
    let listed = path.map(|path| std::env::split_paths(path).collect::<Vec<_>>());
    let mut folders = listed.unwrap_or_default();
    if usual {
        folders.extend(usual_folders());
    }
    folders
        .iter()
        .flat_map(|folder| {
            endings()
                .iter()
                .map(move |end| folder.join(format!("{name}{end}")))
        })
        .find(|candidate| runs(candidate))
        .unwrap_or_else(|| name.into())
}

fn usual_folders() -> Vec<PathBuf> {
    let home = std::env::home_dir().unwrap_or_default();
    let mut folders: Vec<PathBuf> = [".talos/bin", ".local/bin", ".bun/bin"]
        .iter()
        .map(|folder| home.join(folder))
        .collect();
    folders.extend(["/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    folders
}

#[cfg(windows)]
fn endings() -> &'static [&'static str] {
    &[".exe", ".cmd", ".bat", ""]
}

#[cfg(not(windows))]
fn endings() -> &'static [&'static str] {
    &[""]
}

#[cfg(unix)]
fn runs(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|about| about.is_file() && about.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn runs(path: &Path) -> bool {
    path.is_file()
}

#[cfg(windows)]
fn quiet(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(NO_WINDOW);
}

#[cfg(not(windows))]
fn quiet(_command: &mut Command) {}
