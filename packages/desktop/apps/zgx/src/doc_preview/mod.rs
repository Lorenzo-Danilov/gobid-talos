mod archive;
mod docx;
mod entities;
mod html;
mod links;
mod model;
mod numbers;
mod pptx;
#[cfg(test)]
mod tests;
mod xlsx;
mod xml;

use std::{io::Read, path::Path};

use zgx_script::{ScriptHost, Value};

use archive::Archive;
use model::{Model, Trouble};
use xml::{Node, Xml};

pub const MAX_FILE: u64 = 8 * 1024 * 1024;

pub fn install(host: &ScriptHost) {
    host.async_action("files.html_preview", |text| async move {
        let text = crate::auth::text(&text);
        if text.len() as u64 > MAX_FILE {
            return Err(Trouble::TooLarge.code().into());
        }
        shown(off_thread(move || Ok(html::read(&text))).await)
    });
}

pub async fn office_file(path: std::path::PathBuf) -> Result<Value, String> {
    shown(off_thread(move || read_file(&path)).await)
}

fn shown(read: Option<Result<Model, Trouble>>) -> Result<Value, String> {
    read.unwrap_or(Err(Trouble::Broken)).map(|model| model.value()).map_err(|trouble| trouble.code().to_owned())
}

async fn off_thread<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (tx, mut rx) = zgx::task::latest();
    std::thread::spawn(move || {
        tx.send(work());
    });
    rx.recv().await
}

fn read_file(path: &Path) -> Result<Model, Trouble> {
    let about = std::fs::metadata(path).map_err(|_| Trouble::Broken)?;
    if !about.is_file() {
        return Err(Trouble::Unsupported);
    }
    if about.len() > MAX_FILE {
        return Err(Trouble::TooLarge);
    }
    let mut bytes = Vec::with_capacity(about.len() as usize);
    let file = std::fs::File::open(path).map_err(|_| Trouble::Broken)?;
    file.take(MAX_FILE + 1).read_to_end(&mut bytes).map_err(|_| Trouble::Broken)?;
    if bytes.len() as u64 > MAX_FILE {
        return Err(Trouble::TooLarge);
    }
    office(&bytes)
}

fn office(bytes: &[u8]) -> Result<Model, Trouble> {
    read_archive(&Archive::open(bytes)?)
}

fn read_archive(archive: &Archive) -> Result<Model, Trouble> {
    let part = archive.main_part()?;
    let bytes = archive.required(&part)?;
    let root = {
        let mut xml = Xml::new(&bytes)?;
        loop {
            match xml.next()? {
                Node::Open(tag) => break tag.name(),
                Node::End => return Err(Trouble::Broken),
                _ => {}
            }
        }
    };
    match root.as_str() {
        "document" => docx::read(archive, &part, &bytes),
        "workbook" => xlsx::read(archive, &part, &bytes),
        "presentation" => pptx::read(archive, &part, &bytes),
        _ => Err(Trouble::Unsupported),
    }
}
