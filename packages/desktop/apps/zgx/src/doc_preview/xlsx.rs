use super::{
    archive::{Archive, related},
    model::{Model, Sheet, Trouble, clip},
    numbers::{Format, Formats},
    xml::{Node, Tag, Xml},
};

pub const MAX_SHEETS: usize = 50;
pub const MAX_ROWS: usize = 2_000;
pub const MAX_COLUMNS: usize = 60;
pub const MAX_CELLS: usize = 60_000;
pub const MAX_CELL_TEXT: usize = 2_000;
const MAX_STRINGS: usize = 200_000;
const MAX_STRING_BYTES: usize = 16 * 1024 * 1024;
const MAX_ROW_NUMBER: u32 = 1_048_576;

struct Listed {
    name: String,
    hidden: bool,
    relation: String,
}

struct Book {
    strings: Vec<String>,
    formats: Formats,
}

#[derive(Default)]
struct Cell {
    column: usize,
    kind: String,
    format: Format,
    value: String,
    inline: String,
    formula: String,
}

#[derive(Clone, Copy, PartialEq)]
enum Within {
    Nothing,
    Value,
    Inline,
    Formula,
}

pub fn column_index(reference: &str) -> Option<usize> {
    let letters = reference.bytes().take_while(u8::is_ascii_alphabetic).count();
    if letters == 0 || letters > 3 {
        return None;
    }
    let index = reference.bytes().take(letters).fold(0, |n, b| n * 26 + usize::from(b.to_ascii_uppercase() - b'A') + 1);
    Some(index - 1)
}

fn read_strings(bytes: &[u8]) -> Result<Vec<String>, Trouble> {
    let mut xml = Xml::new(bytes)?;
    let (mut out, mut now, mut in_text, mut held) = (Vec::new(), String::new(), false, 0);
    loop {
        match xml.next()? {
            Node::Open(tag) => match tag.name().as_str() {
                "si" => now.clear(),
                "t" => in_text = true,
                "rPh" => xml.skip()?,
                _ => {}
            },
            Node::Text(text) => {
                if in_text {
                    now.push_str(clip(&text, MAX_CELL_TEXT.saturating_sub(now.len())));
                }
            }
            Node::Close(name) => match name.as_str() {
                "t" => in_text = false,
                "si" => {
                    held += now.len();
                    if out.len() >= MAX_STRINGS || held > MAX_STRING_BYTES {
                        return Err(Trouble::TooLarge);
                    }
                    out.push(std::mem::take(&mut now));
                }
                _ => {}
            },
            Node::End => return Ok(out),
        }
    }
}

fn read_book(bytes: &[u8]) -> Result<(Vec<Listed>, bool), Trouble> {
    let mut xml = Xml::new(bytes)?;
    let (mut sheets, mut from_1904) = (Vec::new(), false);
    loop {
        match xml.next()? {
            Node::Open(tag) => match tag.name().as_str() {
                "workbookPr" => from_1904 = matches!(tag.attr("date1904").as_deref(), Some("1" | "true")),
                "sheet" => {
                    if let Some(relation) = tag.relation() {
                        sheets.push(Listed {
                            name: clip(&tag.attr("name").unwrap_or_default(), 100).to_owned(),
                            hidden: tag.attr("state").is_some_and(|state| state != "visible"),
                            relation,
                        });
                    }
                }
                _ => {}
            },
            Node::End => return Ok((sheets, from_1904)),
            _ => {}
        }
    }
}

impl Cell {
    fn open(tag: &Tag, next: usize, formats: &Formats) -> Self {
        let style = tag.attr("s").and_then(|s| s.parse().ok()).unwrap_or(0);
        Self {
            column: tag.attr("r").and_then(|r| column_index(&r)).unwrap_or(next),
            kind: tag.attr("t").unwrap_or_default(),
            format: formats.of(style),
            ..Self::default()
        }
    }

    fn take(&mut self, within: Within, text: &str) {
        let into = match within {
            Within::Value => &mut self.value,
            Within::Inline => &mut self.inline,
            Within::Formula => &mut self.formula,
            Within::Nothing => return,
        };
        into.push_str(clip(text, MAX_CELL_TEXT.saturating_sub(into.len())));
    }

    fn shown(self, book: &Book) -> String {
        let value = self.value.trim();
        match self.kind.as_str() {
            "s" => value.parse::<usize>().ok().and_then(|index| book.strings.get(index).cloned()).unwrap_or_default(),
            "inlineStr" => self.inline,
            "b" if !value.is_empty() => if value == "0" { "FALSE" } else { "TRUE" }.to_owned(),
            "str" | "e" | "d" if !value.is_empty() => self.value,
            _ if value.is_empty() && !self.formula.trim().is_empty() => format!("={}", self.formula.trim()),
            _ => book.formats.show(value, self.format),
        }
    }
}

fn read_sheet(bytes: &[u8], listed: Listed, book: &Book, cells_left: &mut usize) -> Result<Sheet, Trouble> {
    let mut xml = Xml::new(bytes)?;
    let mut sheet = Sheet { name: listed.name, hidden: listed.hidden, ..Sheet::default() };
    let (mut number, mut row, mut next, mut within) = (0_u32, Vec::<String>::new(), 0, Within::Nothing);
    let mut cell: Option<Cell> = None;
    loop {
        match xml.next()? {
            Node::Open(tag) => match tag.name().as_str() {
                "row" => {
                    let said = tag.attr("r").and_then(|r| r.parse().ok()).filter(|r| (1..=MAX_ROW_NUMBER).contains(r));
                    number = said.unwrap_or(number.saturating_add(1));
                    row.clear();
                    next = 0;
                }
                "c" => {
                    let open = Cell::open(&tag, next, &book.formats);
                    next = open.column + 1;
                    cell = Some(open);
                }
                "v" => within = Within::Value,
                "f" => within = Within::Formula,
                "t" => within = Within::Inline,
                "rPh" | "extLst" | "conditionalFormatting" | "dataValidations" => xml.skip()?,
                _ => {}
            },
            Node::Text(text) => {
                if let Some(cell) = &mut cell {
                    cell.take(within, &text);
                }
            }
            Node::Close(name) => match name.as_str() {
                "v" | "f" | "t" => within = Within::Nothing,
                "c" => {
                    let Some(done) = cell.take() else {
                        continue;
                    };
                    let column = done.column;
                    let shown = done.shown(book);
                    if shown.is_empty() {
                        continue;
                    }
                    if column >= MAX_COLUMNS || *cells_left == 0 {
                        sheet.truncated = true;
                        continue;
                    }
                    *cells_left -= 1;
                    if row.len() <= column {
                        row.resize(column + 1, String::new());
                    }
                    row[column] = shown;
                }
                "row" => {
                    if row.is_empty() {
                        continue;
                    }
                    if sheet.rows.len() >= MAX_ROWS || *cells_left == 0 {
                        sheet.truncated = true;
                        return Ok(sheet);
                    }
                    sheet.columns = sheet.columns.max(row.len());
                    sheet.rows.push((number, std::mem::take(&mut row)));
                }
                "sheetData" => return Ok(sheet),
                _ => {}
            },
            Node::End => return Ok(sheet),
        }
    }
}

pub fn read(archive: &Archive, part: &str, workbook: &[u8]) -> Result<Model, Trouble> {
    let (listed, from_1904) = read_book(workbook)?;
    let relations = archive.relations(part)?;
    let extra = |kind: &str| related(&relations, kind).map_or(Ok(None), |name| archive.read(&name));
    let strings = extra("/sharedStrings")?.map_or_else(|| Ok(Vec::new()), |bytes| read_strings(&bytes))?;
    let formats = extra("/styles")?.map_or_else(|| Ok(Formats::default()), |bytes| Formats::read(&bytes))?;
    let book = Book { strings, formats: formats.counted_from_1904(from_1904) };
    let mut truncated = listed.len() > MAX_SHEETS;
    let mut cells_left = MAX_CELLS;
    let mut sheets = Vec::new();
    for listed in listed.into_iter().take(MAX_SHEETS) {
        let relation = relations.get(&listed.relation).filter(|relation| !relation.external).ok_or(Trouble::Broken)?;
        if !relation.kind.ends_with("/worksheet") {
            continue;
        }
        let bytes = archive.required(&relation.target)?;
        let sheet = read_sheet(&bytes, listed, &book, &mut cells_left)?;
        truncated |= sheet.truncated;
        sheets.push(sheet);
    }
    Ok(Model::Sheets { sheets, truncated })
}
