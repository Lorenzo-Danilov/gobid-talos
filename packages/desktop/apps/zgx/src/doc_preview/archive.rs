use std::{
    cell::Cell,
    collections::{HashMap, HashSet},
};

use miniz_oxide::inflate::{TINFLStatus, decompress_to_vec_with_limit};

use super::{
    model::Trouble,
    xml::{Node, Xml},
};

pub const MAX_ENTRIES: usize = 4_096;
pub const MAX_PART: usize = 32 * 1024 * 1024;
pub const MAX_TOTAL: usize = 64 * 1024 * 1024;
const END_SIZE: usize = 22;
const CENTRAL_SIZE: usize = 46;
const LOCAL_SIZE: usize = 30;
const COMPOUND: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const OFFICE_DOCUMENT: &str = "/officeDocument";

struct Entry {
    encrypted: bool,
    method: u16,
    packed: usize,
    size: usize,
    offset: usize,
}

pub struct Archive<'a> {
    bytes: &'a [u8],
    entries: HashMap<String, Entry>,
    part_limit: usize,
    left: Cell<usize>,
}

pub struct Relation {
    pub kind: String,
    pub target: String,
    pub external: bool,
}

fn u16_at(bytes: &[u8], at: usize) -> Result<u16, Trouble> {
    let end = at.checked_add(2).ok_or(Trouble::Broken)?;
    let part = bytes.get(at..end).ok_or(Trouble::Broken)?;
    Ok(u16::from_le_bytes([part[0], part[1]]))
}

fn u32_at(bytes: &[u8], at: usize) -> Result<u32, Trouble> {
    let end = at.checked_add(4).ok_or(Trouble::Broken)?;
    let part = bytes.get(at..end).ok_or(Trouble::Broken)?;
    Ok(u32::from_le_bytes([part[0], part[1], part[2], part[3]]))
}

fn end_record(bytes: &[u8]) -> Result<usize, Trouble> {
    let last = bytes.len().checked_sub(END_SIZE).ok_or(Trouble::Broken)?;
    let first = last.saturating_sub(usize::from(u16::MAX));
    (first..=last).rev().find(|at| bytes[*at..].starts_with(b"PK\x05\x06")).ok_or(Trouble::Broken)
}

pub fn plain_name(name: &str) -> bool {
    !name.is_empty()
        && !name.contains(['\\', '\0', ':'])
        && name.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

impl<'a> Archive<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, Trouble> {
        Self::with_limits(bytes, MAX_PART, MAX_TOTAL)
    }

    pub fn with_limits(bytes: &'a [u8], part_limit: usize, total_limit: usize) -> Result<Self, Trouble> {
        if bytes.starts_with(&COMPOUND) {
            return Err(Trouble::Protected);
        }
        let end = end_record(bytes)?;
        let count = usize::from(u16_at(bytes, end + 10)?);
        let mut at = u32_at(bytes, end + 16)? as usize;
        if count == usize::from(u16::MAX) || at == u32::MAX as usize {
            return Err(Trouble::Unsupported);
        }
        if count > MAX_ENTRIES {
            return Err(Trouble::TooLarge);
        }
        let mut entries = HashMap::with_capacity(count);
        let mut seen = HashSet::with_capacity(count);
        for _ in 0..count {
            if !bytes.get(at..).is_some_and(|rest| rest.starts_with(b"PK\x01\x02")) {
                return Err(Trouble::Broken);
            }
            let name_size = usize::from(u16_at(bytes, at + 28)?);
            let extra = usize::from(u16_at(bytes, at + 30)?);
            let comment = usize::from(u16_at(bytes, at + 32)?);
            let name_at = at + CENTRAL_SIZE;
            let raw = bytes.get(name_at..name_at + name_size).ok_or(Trouble::Broken)?;
            let entry = Entry {
                encrypted: u16_at(bytes, at + 8)? & 1 != 0,
                method: u16_at(bytes, at + 10)?,
                packed: u32_at(bytes, at + 20)? as usize,
                size: u32_at(bytes, at + 24)? as usize,
                offset: u32_at(bytes, at + 42)? as usize,
            };
            at = name_at + name_size + extra + comment;
            let Ok(name) = std::str::from_utf8(raw) else {
                continue;
            };
            if !plain_name(name) {
                continue;
            }
            let key = name.to_ascii_lowercase();
            if !seen.insert(key.clone()) {
                return Err(Trouble::Broken);
            }
            entries.insert(key, entry);
        }
        Ok(Self { bytes, entries, part_limit, left: Cell::new(total_limit) })
    }

    pub fn read(&self, name: &str) -> Result<Option<Vec<u8>>, Trouble> {
        let Some(entry) = self.entries.get(&name.to_ascii_lowercase()) else {
            return Ok(None);
        };
        if entry.encrypted {
            return Err(Trouble::Protected);
        }
        if !self.bytes.get(entry.offset..).is_some_and(|rest| rest.starts_with(b"PK\x03\x04")) {
            return Err(Trouble::Broken);
        }
        let name_size = usize::from(u16_at(self.bytes, entry.offset + 26)?);
        let extra = usize::from(u16_at(self.bytes, entry.offset + 28)?);
        let start = entry.offset + LOCAL_SIZE + name_size + extra;
        let packed = self.bytes.get(start..start.saturating_add(entry.packed)).ok_or(Trouble::Broken)?;
        let limit = self.part_limit.min(self.left.get());
        if entry.size > limit {
            return Err(Trouble::TooLarge);
        }
        let out = match entry.method {
            0 if packed.len() > limit => return Err(Trouble::TooLarge),
            0 => packed.to_vec(),
            8 => decompress_to_vec_with_limit(packed, limit).map_err(|error| match error.status {
                TINFLStatus::HasMoreOutput => Trouble::TooLarge,
                _ => Trouble::Broken,
            })?,
            _ => return Err(Trouble::Unsupported),
        };
        self.left.set(self.left.get().saturating_sub(out.len()));
        if out.len() != entry.size {
            return Err(Trouble::Broken);
        }
        Ok(Some(out))
    }

    pub fn required(&self, name: &str) -> Result<Vec<u8>, Trouble> {
        self.read(name)?.ok_or(Trouble::Broken)
    }

    pub fn relations(&self, part: &str) -> Result<HashMap<String, Relation>, Trouble> {
        let (folder, file) = part.rsplit_once('/').unwrap_or(("", part));
        let name = if folder.is_empty() { format!("_rels/{file}.rels") } else { format!("{folder}/_rels/{file}.rels") };
        let mut out = HashMap::new();
        let Some(bytes) = self.read(&name)? else {
            return Ok(out);
        };
        let mut xml = Xml::new(&bytes)?;
        loop {
            match xml.next()? {
                Node::Open(tag) if tag.name() == "Relationship" => {
                    let (Some(id), Some(target)) = (tag.attr("Id"), tag.attr("Target")) else {
                        continue;
                    };
                    let external = tag.attr("TargetMode").is_some_and(|mode| mode.eq_ignore_ascii_case("External"));
                    let target = if external { Some(target) } else { inside(folder, &target) };
                    if let Some(target) = target
                        && out.len() < MAX_ENTRIES
                    {
                        out.insert(id, Relation { kind: tag.attr("Type").unwrap_or_default(), target, external });
                    }
                }
                Node::End => return Ok(out),
                _ => {}
            }
        }
    }

    pub fn main_part(&self) -> Result<String, Trouble> {
        let found = self
            .relations("")?
            .into_values()
            .find(|relation| !relation.external && relation.kind.ends_with(OFFICE_DOCUMENT))
            .map(|relation| relation.target);
        found
            .or_else(|| {
                ["word/document.xml", "xl/workbook.xml", "ppt/presentation.xml"]
                    .into_iter()
                    .find(|name| self.entries.contains_key(*name))
                    .map(str::to_owned)
            })
            .ok_or(Trouble::Broken)
    }
}

pub fn related(relations: &HashMap<String, Relation>, kind: &str) -> Option<String> {
    relations
        .values()
        .filter(|relation| !relation.external && relation.kind.ends_with(kind))
        .map(|relation| relation.target.clone())
        .min()
}

pub fn inside(folder: &str, target: &str) -> Option<String> {
    if target.contains(['\\', '\0', ':']) {
        return None;
    }
    let (mut parts, rest): (Vec<&str>, &str) = match target.strip_prefix('/') {
        Some(rest) => (Vec::new(), rest),
        None => (folder.split('/').filter(|part| !part.is_empty()).collect(), target),
    };
    for part in rest.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}
