use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};

use crate::error::{Error, Result};

const TYPES: [(&str, &str); 5] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Image {
    File(PathBuf),
    Bytes { mime: String, bytes: Vec<u8> },
}

impl Image {
    pub(crate) fn load(&self) -> Result<Value> {
        match self {
            Self::File(path) => {
                let bytes = std::fs::read(path).map_err(|error| {
                    Error::new(
                        "IMAGE",
                        format!("Non riesco a leggere {}: {error}", path.display()),
                    )
                });
                let mime = mime(path).ok_or_else(|| unknown(&path.display().to_string()))?;
                let name = path.file_name().unwrap_or_default().to_string_lossy();
                Ok(json!({ "data": STANDARD.encode(bytes?), "mime": mime, "filename": name }))
            }
            Self::Bytes { mime, bytes } if TYPES.iter().any(|(_, known)| known == mime) => {
                Ok(json!({ "data": STANDARD.encode(bytes), "mime": mime }))
            }
            Self::Bytes { mime, .. } => Err(unknown(mime)),
        }
    }
}

fn mime(path: &Path) -> Option<&'static str> {
    let ending = path.extension()?.to_str()?.to_ascii_lowercase();
    TYPES
        .iter()
        .find(|(known, _)| *known == ending)
        .map(|(_, mime)| *mime)
}

fn unknown(what: &str) -> Error {
    Error::new("IMAGE", format!("tipo di immagine non supportato: {what}"))
}
