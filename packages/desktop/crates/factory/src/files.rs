use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde_json::{Value, json};

const HEAD_BYTES: u64 = 4_096;
const HEAD_LINES: usize = 14;
const MAX_LINE: usize = 160;
const WHOLE_BYTES: u64 = 200_000;
const MAX_FILES: usize = 200;
const PRIVATE: [&str; 6] = [".env", ".pem", ".key", ".p12", "id_rsa", "id_ed25519"];

pub fn shown(project: &Path, files: &[String]) -> Result<Value, String> {
    let root = project.canonicalize().map_err(|error| error.to_string())?;
    let list: Vec<Value> = files
        .iter()
        .take(MAX_FILES)
        .filter_map(|asked| {
            let path = inside(&root, asked)?;
            let about = path.metadata().ok()?;
            let kind = kind(&path);
            let head = match kind {
                "image" | "file" => String::new(),
                _ => text(&path, HEAD_BYTES)?.0,
            };
            let lines: Vec<String> = head
                .lines()
                .take(HEAD_LINES)
                .map(|line| line.chars().take(MAX_LINE).collect())
                .collect();
            Some(json!({
                "asked": asked,
                "path": path.strip_prefix(&root).ok()?.to_string_lossy(),
                "full": path.to_string_lossy(),
                "name": path.file_name()?.to_string_lossy(),
                "kind": kind,
                "size": about.len(),
                "changed": about.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_secs(),
                "lines": lines,
            }))
        })
        .collect();
    Ok(json!({ "files": list }))
}

pub fn whole(project: &Path, asked: &str) -> Result<Value, String> {
    let root = project.canonicalize().map_err(|error| error.to_string())?;
    let path = inside(&root, asked).ok_or("this file isn't here any more")?;
    let (text, cut) = text(&path, WHOLE_BYTES).ok_or("this file isn't text")?;
    Ok(json!({ "text": text, "cut": cut }))
}

fn inside(root: &Path, asked: &str) -> Option<PathBuf> {
    let path = root.join(asked).canonicalize().ok()?;
    let name = path.file_name()?.to_string_lossy().to_lowercase();
    let private = PRIVATE
        .iter()
        .any(|word| name.starts_with(word) || name.ends_with(word));
    let own = path.strip_prefix(root).ok()?.starts_with(".git");
    (path.is_file() && !private && !own).then_some(path)
}

fn kind(path: &Path) -> &'static str {
    let ending = path
        .extension()
        .map(|kind| kind.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match ending.as_str() {
        "md" | "mdx" | "txt" | "rst" => "document",
        "csv" | "tsv" => "table",
        "png" | "jpg" | "jpeg" | "webp" | "gif" => "image",
        "pdf" | "zip" | "docx" | "xlsx" | "pptx" | "mp4" | "mp3" | "wav" | "ico" | "woff2" => {
            "file"
        }
        _ => "code",
    }
}

fn text(path: &Path, most: u64) -> Option<(String, bool)> {
    let long = fs::metadata(path).ok()?.len() > most;
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(most)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.contains(&0) {
        return None;
    }
    Some((String::from_utf8_lossy(&bytes).into_owned(), long))
}
