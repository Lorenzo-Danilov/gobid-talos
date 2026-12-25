use zgx_script::Value;

pub const MAX_BLOCKS: usize = 4_000;
pub const MAX_TEXT: usize = 1_000_000;
pub const MAX_PARAGRAPH: usize = 20_000;
pub const MAX_RUNS: usize = 1_000;
pub const MAX_TABLE_ROWS: usize = 200;
pub const MAX_TABLE_COLUMNS: usize = 24;
pub const MAX_TABLE_CELLS: usize = 6_000;
const LIST_CHUNK: usize = 40;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trouble {
    Broken,
    TooLarge,
    Protected,
    Unsupported,
}

impl Trouble {
    pub fn code(self) -> &'static str {
        match self {
            Self::Broken => "broken",
            Self::TooLarge => "too_large",
            Self::Protected => "protected",
            Self::Unsupported => "unsupported",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Style {
    pub bold: bool,
    pub italic: bool,
    pub strike: bool,
    pub code: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Run {
    pub text: String,
    pub style: Style,
    pub link: Option<String>,
    pub picture: bool,
}

pub type Runs = Vec<Run>;

#[derive(Clone, Debug, PartialEq)]
pub enum Block {
    Paragraph(Runs),
    Heading(u8, Runs),
    List { ordered: bool, start: u32, items: Vec<Vec<Block>> },
    Quote(Vec<Block>),
    Code(String),
    Table(Vec<Vec<Runs>>),
    Rule,
}

#[derive(Debug, Default, PartialEq)]
pub struct Sheet {
    pub name: String,
    pub hidden: bool,
    pub columns: usize,
    pub rows: Vec<(u32, Vec<String>)>,
    pub truncated: bool,
}

#[derive(Debug, Default, PartialEq)]
pub struct Slide {
    pub number: usize,
    pub hidden: bool,
    pub title: String,
    pub blocks: Vec<Block>,
}

#[derive(Debug, PartialEq)]
pub enum Model {
    Document { blocks: Vec<Block>, truncated: bool },
    Sheets { sheets: Vec<Sheet>, truncated: bool },
    Slides { slides: Vec<Slide>, truncated: bool },
}

#[derive(Debug, Default)]
pub struct Budget {
    blocks: usize,
    text: usize,
    cells: usize,
    pub truncated: bool,
}

impl Budget {
    pub fn spent(&self) -> bool {
        self.blocks >= MAX_BLOCKS || self.text >= MAX_TEXT
    }

    pub fn block(&mut self) -> bool {
        if self.spent() {
            self.truncated = true;
            return false;
        }
        self.blocks += 1;
        true
    }

    pub fn cell(&mut self) -> bool {
        if self.cells >= MAX_TABLE_CELLS {
            self.truncated = true;
            return false;
        }
        self.cells += 1;
        true
    }

    pub fn push(&mut self, into: &mut String, text: &str) {
        let room = MAX_PARAGRAPH.saturating_sub(into.len()).min(MAX_TEXT.saturating_sub(self.text));
        let kept = clip(text, room);
        self.truncated |= kept.len() < text.len();
        self.text += kept.len();
        into.push_str(kept);
    }

    pub fn append(&mut self, into: &mut Runs, text: &str, style: Style, link: Option<&str>) {
        if into.len() >= MAX_RUNS {
            self.truncated = true;
            return;
        }
        let held: usize = into.iter().map(|run| run.text.len()).sum();
        let room = MAX_PARAGRAPH.saturating_sub(held).min(MAX_TEXT.saturating_sub(self.text));
        let kept = clip(text, room);
        if kept.len() < text.len() {
            self.truncated = true;
        }
        if kept.is_empty() {
            return;
        }
        self.text += kept.len();
        match into.last_mut() {
            Some(last) if !last.picture && last.style == style && last.link.as_deref() == link => last.text.push_str(kept),
            _ => into.push(Run { text: kept.to_owned(), style, link: link.map(str::to_owned), picture: false }),
        }
    }

    pub fn picture(&mut self, into: &mut Runs, alt: &str) {
        if into.len() >= MAX_RUNS {
            self.truncated = true;
            return;
        }
        let alt = clip(alt.trim(), 300);
        self.text += alt.len() + 1;
        into.push(Run { text: alt.to_owned(), picture: true, ..Run::default() });
    }
}

pub fn clip(text: &str, most: usize) -> &str {
    if text.len() <= most {
        return text;
    }
    let mut end = most;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

pub fn shows(runs: &[Run]) -> bool {
    runs.iter().any(|run| run.picture || !run.text.trim().is_empty())
}

pub fn plain(runs: &[Run]) -> String {
    runs.iter().map(|run| run.text.as_str()).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn flatten(blocks: Vec<Block>, into: &mut Runs) {
    let mut line = |runs: Runs| {
        if !shows(&runs) {
            return;
        }
        if !into.is_empty() {
            into.push(Run { text: "\n".into(), ..Run::default() });
        }
        into.extend(runs);
    };
    let mut nested = Vec::new();
    for block in blocks {
        match block {
            Block::Paragraph(runs) | Block::Heading(_, runs) => line(runs),
            Block::Code(text) => line(vec![Run { text, style: Style { code: true, ..Style::default() }, ..Run::default() }]),
            Block::Table(rows) => {
                for row in rows {
                    let mut joined = Runs::new();
                    for cell in row {
                        if !joined.is_empty() {
                            joined.push(Run { text: "  ".into(), ..Run::default() });
                        }
                        joined.extend(cell);
                    }
                    line(joined);
                }
            }
            Block::List { items, .. } => {
                for item in items {
                    flatten(item, &mut nested);
                    line(std::mem::take(&mut nested));
                }
            }
            Block::Quote(inner) => {
                flatten(inner, &mut nested);
                line(std::mem::take(&mut nested));
            }
            Block::Rule => {}
        }
    }
}

#[derive(Default)]
pub struct Flow {
    blocks: Vec<Block>,
    lines: Vec<ListLine>,
}

impl Flow {
    pub fn push(&mut self, block: Block) {
        self.settle();
        self.blocks.push(block);
    }

    pub fn line(&mut self, line: ListLine) {
        self.lines.push(line);
    }

    fn settle(&mut self) {
        if !self.lines.is_empty() {
            self.blocks.extend(nest(std::mem::take(&mut self.lines)));
        }
    }

    pub fn finish(mut self) -> Vec<Block> {
        self.settle();
        self.blocks
    }
}

pub fn table(rows: Vec<Vec<Runs>>) -> Option<Block> {
    let columns = rows.iter().map(Vec::len).max().unwrap_or(0);
    if columns == 0 || !rows.iter().flatten().any(|cell| shows(cell)) {
        return None;
    }
    let mut rows = rows;
    for row in &mut rows {
        row.resize_with(columns, Runs::new);
    }
    Some(Block::Table(rows))
}

pub struct ListLine {
    pub level: usize,
    pub ordered: bool,
    pub number: u32,
    pub runs: Runs,
}

pub fn nest(lines: Vec<ListLine>) -> Vec<Block> {
    let mut lines = lines.into_iter().peekable();
    let mut out = Vec::new();
    while let Some(first) = lines.peek() {
        let level = first.level;
        out.push(nest_level(&mut lines, level));
    }
    out
}

fn nest_level(lines: &mut std::iter::Peekable<std::vec::IntoIter<ListLine>>, level: usize) -> Block {
    let (ordered, start) = lines.peek().map_or((false, 1), |line| (line.ordered, line.number));
    let mut items: Vec<Vec<Block>> = Vec::new();
    while let Some(next) = lines.peek() {
        if next.level > level && !items.is_empty() {
            let deeper = next.level;
            let inner = nest_level(lines, deeper);
            if let Some(item) = items.last_mut() {
                item.push(inner);
            }
            continue;
        }
        if next.level != level || next.ordered != ordered || items.len() >= LIST_CHUNK {
            break;
        }
        if let Some(line) = lines.next() {
            items.push(vec![Block::Paragraph(line.runs)]);
        }
    }
    Block::List { ordered, start, items }
}

pub fn chunk_lists(blocks: Vec<Block>) -> Vec<Block> {
    let mut out = Vec::with_capacity(blocks.len());
    for block in blocks {
        match block {
            Block::List { ordered, start, items } if items.len() > LIST_CHUNK => {
                let mut at = start;
                let mut items = items.into_iter().peekable();
                while items.peek().is_some() {
                    let part: Vec<_> = items.by_ref().take(LIST_CHUNK).collect();
                    let next = at.saturating_add(part.len() as u32);
                    out.push(Block::List { ordered, start: at, items: part });
                    at = next;
                }
            }
            other => out.push(other),
        }
    }
    out
}

fn list(items: Vec<Value>) -> Value {
    Value::List(items.into())
}

fn runs_value(runs: &[Run]) -> Value {
    list(
        runs.iter()
            .map(|run| {
                let mut fields = vec![("x", Value::from(run.text.as_str()))];
                for (key, on) in [
                    ("b", run.style.bold),
                    ("i", run.style.italic),
                    ("s", run.style.strike),
                    ("c", run.style.code),
                    ("picture", run.picture),
                ] {
                    if on {
                        fields.push((key, Value::Bool(true)));
                    }
                }
                if let Some(link) = &run.link {
                    fields.push(("a", Value::from(link.as_str())));
                }
                Value::record(fields)
            })
            .collect(),
    )
}

fn block_value(block: &Block) -> Value {
    match block {
        Block::Paragraph(runs) => Value::record([("t", Value::from("p")), ("s", runs_value(runs))]),
        Block::Heading(level, runs) => {
            Value::record([("t", Value::from("h")), ("l", Value::Num(f64::from(*level))), ("s", runs_value(runs))])
        }
        Block::List { ordered, start, items } => Value::record([
            ("t", Value::from(if *ordered { "ol" } else { "ul" })),
            ("start", Value::Num(f64::from(*start))),
            ("items", list(items.iter().map(|item| blocks_value(item)).collect())),
        ]),
        Block::Quote(inner) => Value::record([("t", Value::from("quote")), ("b", blocks_value(inner))]),
        Block::Code(text) => {
            Value::record([("t", Value::from("code")), ("lang", Value::from("")), ("text", Value::from(text.as_str()))])
        }
        Block::Table(rows) => {
            let row = |row: &Vec<Runs>| list(row.iter().map(|cell| runs_value(cell)).collect());
            Value::record([
                ("t", Value::from("table")),
                ("head", rows.first().map_or_else(|| list(Vec::new()), row)),
                ("rows", list(rows.iter().skip(1).map(row).collect())),
            ])
        }
        Block::Rule => Value::record([("t", Value::from("hr"))]),
    }
}

pub fn blocks_value(blocks: &[Block]) -> Value {
    list(blocks.iter().map(block_value).collect())
}

pub fn column_name(index: usize) -> String {
    let mut n = index + 1;
    let mut out = Vec::new();
    while n > 0 {
        out.push(b'A' + ((n - 1) % 26) as u8);
        n = (n - 1) / 26;
    }
    out.iter().rev().map(|b| *b as char).collect()
}

fn sheet_value(sheet: &Sheet) -> Value {
    let names: Vec<String> = (0..sheet.columns).map(column_name).collect();
    let rows = sheet
        .rows
        .iter()
        .map(|(number, cells)| {
            let mut fields = vec![("#", Value::from(number.to_string().as_str()))];
            for (name, cell) in names.iter().zip(cells) {
                if !cell.is_empty() {
                    fields.push((name.as_str(), Value::from(cell.as_str())));
                }
            }
            Value::record(fields)
        })
        .collect();
    Value::record([
        ("name", Value::from(sheet.name.as_str())),
        ("hidden", Value::Bool(sheet.hidden)),
        ("columns", list(names.iter().map(|name| Value::from(name.as_str())).collect())),
        ("rows", list(rows)),
        ("truncated", Value::Bool(sheet.truncated)),
    ])
}

fn slide_value(slide: &Slide) -> Value {
    Value::record([
        ("number", Value::Num(slide.number as f64)),
        ("hidden", Value::Bool(slide.hidden)),
        ("title", Value::from(slide.title.as_str())),
        ("blocks", blocks_value(&slide.blocks)),
    ])
}

impl Model {
    pub fn value(&self) -> Value {
        let (kind, key, content, truncated) = match self {
            Self::Document { blocks, truncated } => ("document", "blocks", blocks_value(blocks), *truncated),
            Self::Sheets { sheets, truncated } => ("sheets", "sheets", list(sheets.iter().map(sheet_value).collect()), *truncated),
            Self::Slides { slides, truncated } => ("slides", "slides", list(slides.iter().map(slide_value).collect()), *truncated),
        };
        Value::record([("kind", Value::from(kind)), (key, content), ("truncated", Value::Bool(truncated))])
    }
}
