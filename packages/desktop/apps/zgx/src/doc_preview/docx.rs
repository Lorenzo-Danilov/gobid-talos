use std::collections::HashMap;

use super::{
    archive::{Archive, Relation, related},
    links,
    model::{Block, Budget, Flow, ListLine, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, Model, Runs, Style, Trouble, chunk_lists, flatten, shows, table},
    xml::{Node, Tag, Xml},
};

const MAX_STYLES: usize = 5_000;
const MAX_LEVEL: usize = 8;

#[derive(Clone, Default)]
struct StyleInfo {
    base: Option<String>,
    heading: Option<u8>,
    list: Option<(String, usize)>,
}

#[derive(Default)]
struct Numbering {
    abstracts: HashMap<String, HashMap<usize, bool>>,
    numbers: HashMap<String, String>,
}

#[derive(Default)]
struct Paragraph {
    style: Option<String>,
    number: Option<String>,
    level: Option<usize>,
    outline: Option<u8>,
    runs: Runs,
}

#[derive(Default)]
struct Grid {
    rows: Vec<Vec<Runs>>,
    row: Vec<Runs>,
    cell: Flow,
    span: usize,
}

struct Reader<'a> {
    relations: &'a HashMap<String, Relation>,
    styles: HashMap<String, StyleInfo>,
    numbering: Numbering,
    counters: HashMap<(String, usize), u32>,
    budget: Budget,
    flow: Flow,
    grids: Vec<Grid>,
    paragraphs: Vec<Paragraph>,
    links: Vec<Option<String>>,
    run: (Style, bool),
}

fn number(tag: &Tag) -> Option<usize> {
    tag.attr("val")?.parse().ok()
}

fn heading_name(name: &str) -> Option<u8> {
    let name = name.trim().to_ascii_lowercase();
    if name == "title" {
        return Some(1);
    }
    let level: u8 = name.strip_prefix("heading ")?.trim().parse().ok()?;
    (1..=9).contains(&level).then_some(level.min(6))
}

fn outline(tag: &Tag) -> Option<u8> {
    let level = number(tag)?;
    (level < 9).then(|| (level as u8 + 1).min(6))
}

fn read_styles(bytes: &[u8]) -> Result<HashMap<String, StyleInfo>, Trouble> {
    let mut xml = Xml::new(bytes)?;
    let mut out = HashMap::new();
    let mut now: Option<(String, StyleInfo)> = None;
    loop {
        match xml.next()? {
            Node::Open(tag) => {
                let name = tag.name();
                if name == "style" {
                    now = tag.attr("styleId").map(|id| (id, StyleInfo::default()));
                    continue;
                }
                let Some((_, info)) = &mut now else {
                    continue;
                };
                match name.as_str() {
                    "name" => info.heading = info.heading.or_else(|| heading_name(&tag.attr("val").unwrap_or_default())),
                    "basedOn" => info.base = tag.attr("val"),
                    "outlineLvl" => info.heading = info.heading.or_else(|| outline(&tag)),
                    "numId" => {
                        let level = info.list.as_ref().map_or(0, |list| list.1);
                        info.list = tag.attr("val").map(|id| (id, level));
                    }
                    "ilvl" => {
                        let id = info.list.take().map(|list| list.0).unwrap_or_default();
                        info.list = Some((id, number(&tag).unwrap_or(0)));
                    }
                    _ => {}
                }
            }
            Node::Close(name) if name == "style" => {
                if let Some((id, info)) = now.take()
                    && out.len() < MAX_STYLES
                {
                    out.insert(id, info);
                }
            }
            Node::End => return Ok(out),
            _ => {}
        }
    }
}

fn read_numbering(bytes: &[u8]) -> Result<Numbering, Trouble> {
    let mut xml = Xml::new(bytes)?;
    let mut out = Numbering::default();
    let (mut in_abstract, mut in_number, mut level) = (None::<String>, None::<String>, 0);
    loop {
        match xml.next()? {
            Node::Open(tag) => match tag.name().as_str() {
                "abstractNum" => in_abstract = tag.attr("abstractNumId"),
                "num" => in_number = tag.attr("numId"),
                "lvl" => level = tag.attr("ilvl").and_then(|v| v.parse().ok()).unwrap_or(0),
                "numFmt" => {
                    if let Some(id) = &in_abstract
                        && out.abstracts.len() < MAX_STYLES
                    {
                        let ordered = !matches!(tag.attr("val").as_deref(), Some("bullet" | "none") | None);
                        out.abstracts.entry(id.clone()).or_default().insert(level, ordered);
                    }
                }
                "abstractNumId" => {
                    if let (Some(number), Some(id)) = (&in_number, tag.attr("val"))
                        && out.numbers.len() < MAX_STYLES
                    {
                        out.numbers.insert(number.clone(), id);
                    }
                }
                _ => {}
            },
            Node::Close(name) if name == "abstractNum" => in_abstract = None,
            Node::Close(name) if name == "num" => in_number = None,
            Node::End => return Ok(out),
            _ => {}
        }
    }
}

impl Numbering {
    fn ordered(&self, id: &str, level: usize) -> bool {
        self.numbers.get(id).and_then(|id| self.abstracts.get(id)).and_then(|levels| levels.get(&level)).copied().unwrap_or(false)
    }
}

impl Reader<'_> {
    fn styled<T>(&self, id: Option<&String>, pick: impl Fn(&StyleInfo) -> Option<T>) -> Option<T> {
        let mut id = id;
        for _ in 0..12 {
            let info = self.styles.get(id?)?;
            if let Some(found) = pick(info) {
                return Some(found);
            }
            id = info.base.as_ref();
        }
        None
    }

    fn emit(&mut self, block: Block) {
        if self.budget.block() {
            self.flow().push(block);
        }
    }

    fn flow(&mut self) -> &mut Flow {
        match self.grids.last_mut() {
            Some(grid) => &mut grid.cell,
            None => &mut self.flow,
        }
    }

    fn end_paragraph(&mut self) {
        let Some(paragraph) = self.paragraphs.pop() else {
            return;
        };
        if !shows(&paragraph.runs) {
            return;
        }
        let style = paragraph.style.as_ref();
        if let Some(level) = paragraph.outline.or_else(|| self.styled(style, |info| info.heading)) {
            self.emit(Block::Heading(level, paragraph.runs));
            return;
        }
        let inherited = self.styled(style, |info| info.list.clone());
        let id = paragraph.number.or_else(|| inherited.as_ref().map(|list| list.0.clone())).filter(|id| !id.is_empty() && id != "0");
        let Some(id) = id else {
            self.emit(Block::Paragraph(paragraph.runs));
            return;
        };
        let level = paragraph.level.or(inherited.map(|list| list.1)).unwrap_or(0).min(MAX_LEVEL);
        let ordered = self.numbering.ordered(&id, level);
        for deeper in level + 1..=MAX_LEVEL {
            self.counters.remove(&(id.clone(), deeper));
        }
        let count = self.counters.entry((id, level)).or_insert(0);
        *count = count.saturating_add(1);
        let line = ListLine { level, ordered, number: *count, runs: paragraph.runs };
        if self.budget.block() {
            self.flow().line(line);
        }
    }

    fn text(&mut self, text: &str) {
        let (style, hidden) = self.run;
        let link = self.links.iter().rev().flatten().next().cloned();
        if let (false, Some(paragraph)) = (hidden, self.paragraphs.last_mut()) {
            self.budget.append(&mut paragraph.runs, text, style, link.as_deref());
        }
    }

    fn picture(&mut self, alt: &str) {
        if let Some(paragraph) = self.paragraphs.last_mut() {
            self.budget.picture(&mut paragraph.runs, alt);
        }
    }

    fn paragraph_properties(&mut self, xml: &mut Xml) -> Result<(), Trouble> {
        let mut depth = 1;
        while depth > 0 {
            match xml.next()? {
                Node::Open(tag) => {
                    depth += 1;
                    let Some(paragraph) = self.paragraphs.last_mut() else {
                        continue;
                    };
                    match tag.name().as_str() {
                        "pStyle" => paragraph.style = tag.attr("val"),
                        "numId" => paragraph.number = tag.attr("val"),
                        "ilvl" => paragraph.level = number(&tag),
                        "outlineLvl" => paragraph.outline = outline(&tag),
                        "rPr" | "pPrChange" => {
                            xml.skip()?;
                            depth -= 1;
                        }
                        _ => {}
                    }
                }
                Node::Close(_) => depth -= 1,
                Node::Text(_) => {}
                Node::End => return Err(Trouble::Broken),
            }
        }
        Ok(())
    }

    fn run_properties(&mut self, xml: &mut Xml) -> Result<(), Trouble> {
        let mut depth = 1;
        while depth > 0 {
            match xml.next()? {
                Node::Open(tag) => {
                    depth += 1;
                    match tag.name().as_str() {
                        "b" => self.run.0.bold = tag.on(),
                        "i" => self.run.0.italic = tag.on(),
                        "strike" | "dstrike" => self.run.0.strike = tag.on(),
                        "vanish" => self.run.1 = tag.on(),
                        "rPrChange" => {
                            xml.skip()?;
                            depth -= 1;
                        }
                        _ => {}
                    }
                }
                Node::Close(_) => depth -= 1,
                Node::Text(_) => {}
                Node::End => return Err(Trouble::Broken),
            }
        }
        Ok(())
    }

    fn end_cell(&mut self) {
        let fits = self.budget.cell();
        let Some(grid) = self.grids.last_mut() else {
            return;
        };
        let mut runs = Runs::new();
        flatten(std::mem::take(&mut grid.cell).finish(), &mut runs);
        let span = std::mem::take(&mut grid.span).max(1);
        if grid.row.len() >= MAX_TABLE_COLUMNS || !fits {
            self.budget.truncated = true;
            return;
        }
        grid.row.push(runs);
        let filled = (grid.row.len() + span - 1).min(MAX_TABLE_COLUMNS);
        grid.row.resize_with(filled, Runs::new);
    }

    fn end_row(&mut self) {
        let Some(grid) = self.grids.last_mut() else {
            return;
        };
        let row = std::mem::take(&mut grid.row);
        if grid.rows.len() >= MAX_TABLE_ROWS {
            self.budget.truncated = true;
        } else if !row.is_empty() {
            grid.rows.push(row);
        }
    }

    fn body(&mut self, xml: &mut Xml) -> Result<(), Trouble> {
        let (mut in_text, mut alt) = (false, String::new());
        loop {
            if self.budget.spent() {
                self.budget.truncated = true;
                return Ok(());
            }
            match xml.next()? {
                Node::Open(tag) => match tag.name().as_str() {
                    "p" => {
                        self.paragraphs.push(Paragraph::default());
                        self.run = Default::default();
                    }
                    "pPr" => self.paragraph_properties(xml)?,
                    "r" => self.run = Default::default(),
                    "rPr" => self.run_properties(xml)?,
                    "t" => in_text = true,
                    "tab" => self.text("\t"),
                    "br" | "cr" => self.text("\n"),
                    "noBreakHyphen" => self.text("-"),
                    "hyperlink" => {
                        let target = tag.relation().and_then(|id| self.relations.get(&id)).filter(|relation| relation.external);
                        self.links.push(target.and_then(|relation| links::web(&relation.target)));
                    }
                    "docPr" => {
                        alt = tag.attr("descr").or_else(|| tag.attr("title")).unwrap_or_default();
                    }
                    "pic" => self.picture(&std::mem::take(&mut alt)),
                    "tbl" => self.grids.push(Grid::default()),
                    "gridSpan" => {
                        if let Some(grid) = self.grids.last_mut() {
                            grid.span = number(&tag).unwrap_or(1).min(MAX_TABLE_COLUMNS);
                        }
                    }
                    "Fallback" | "del" | "moveFrom" | "delText" | "instrText" | "sectPr" | "sdtPr" | "tblPr" | "tblPrEx" | "trPr" => xml.skip()?,
                    _ => {}
                },
                Node::Text(text) => {
                    if in_text {
                        self.text(&text);
                    }
                }
                Node::Close(name) => match name.as_str() {
                    "t" => in_text = false,
                    "p" => self.end_paragraph(),
                    "hyperlink" => {
                        self.links.pop();
                    }
                    "tc" => self.end_cell(),
                    "tr" => self.end_row(),
                    "tbl" => {
                        if let Some(block) = self.grids.pop().and_then(|grid| table(grid.rows)) {
                            self.emit(block);
                        }
                    }
                    _ => {}
                },
                Node::End => return Ok(()),
            }
        }
    }

    fn finish(mut self) -> Model {
        while !self.paragraphs.is_empty() {
            self.end_paragraph();
        }
        while !self.grids.is_empty() {
            self.end_cell();
            self.end_row();
            if let Some(block) = self.grids.pop().and_then(|grid| table(grid.rows)) {
                self.flow().push(block);
            }
        }
        Model::Document { blocks: chunk_lists(self.flow.finish()), truncated: self.budget.truncated }
    }
}

pub fn read(archive: &Archive, part: &str, document: &[u8]) -> Result<Model, Trouble> {
    let relations = archive.relations(part)?;
    let extra = |kind: &str| related(&relations, kind).map_or(Ok(None), |name| archive.read(&name));
    let styles = extra("/styles")?.map_or_else(|| Ok(HashMap::new()), |bytes| read_styles(&bytes))?;
    let numbering = extra("/numbering")?.map_or_else(|| Ok(Numbering::default()), |bytes| read_numbering(&bytes))?;
    let mut reader = Reader {
        relations: &relations,
        styles,
        numbering,
        counters: HashMap::new(),
        budget: Budget::default(),
        flow: Flow::default(),
        grids: Vec::new(),
        paragraphs: Vec::new(),
        links: Vec::new(),
        run: Default::default(),
    };
    reader.body(&mut Xml::new(document)?)?;
    Ok(reader.finish())
}
