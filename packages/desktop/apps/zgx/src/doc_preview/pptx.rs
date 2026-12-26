use std::collections::HashMap;

use super::{
    archive::{Archive, Relation},
    links,
    model::{Block, Budget, Flow, ListLine, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, Model, Runs, Slide, Style, Trouble, chunk_lists, flatten, plain, shows, table},
    xml::{Node, Tag, Xml},
};

pub const MAX_SLIDES: usize = 300;
const MAX_LEVEL: usize = 8;

#[derive(Clone, Copy, Default, PartialEq)]
enum Role {
    #[default]
    Plain,
    Title,
    Body,
    Furniture,
}

#[derive(Clone, Copy, PartialEq)]
enum Bullet {
    Dot,
    Number,
    Off,
}

#[derive(Default)]
struct Paragraph {
    level: usize,
    bullet: Option<Bullet>,
    runs: Runs,
}

#[derive(Default)]
struct Grid {
    rows: Vec<Vec<Runs>>,
    row: Vec<Runs>,
}

struct Reader<'a> {
    relations: &'a HashMap<String, Relation>,
    budget: &'a mut Budget,
    flow: Flow,
    cell: Flow,
    grid: Option<Grid>,
    title: Runs,
    role: Role,
    paragraph: Option<Paragraph>,
    count: u32,
    style: Style,
    link: Option<String>,
    hidden: bool,
}

fn role(tag: &Tag) -> Role {
    match tag.attr("type").as_deref() {
        Some("title" | "ctrTitle") => Role::Title,
        Some("sldNum" | "dt" | "ftr" | "hdr") => Role::Furniture,
        Some("subTitle") => Role::Plain,
        _ => Role::Body,
    }
}

fn flag(tag: &Tag, name: &str) -> bool {
    matches!(tag.attr(name).as_deref(), Some("1" | "true"))
}

impl Reader<'_> {
    fn text(&mut self, text: &str) {
        if self.role == Role::Furniture {
            return;
        }
        if let Some(paragraph) = &mut self.paragraph {
            self.budget.append(&mut paragraph.runs, text, self.style, self.link.as_deref());
        }
    }

    fn end_paragraph(&mut self) {
        let Some(paragraph) = self.paragraph.take() else {
            return;
        };
        if !shows(&paragraph.runs) {
            return;
        }
        if self.role == Role::Title && self.grid.is_none() {
            if !self.title.is_empty() {
                self.budget.append(&mut self.title, " ", Style::default(), None);
            }
            self.title.extend(paragraph.runs);
            return;
        }
        if !self.budget.block() {
            return;
        }
        let bullet = paragraph.bullet.unwrap_or(if self.role == Role::Body { Bullet::Dot } else { Bullet::Off });
        let flow = if self.grid.is_some() { &mut self.cell } else { &mut self.flow };
        if bullet == Bullet::Off {
            self.count = 0;
            flow.push(Block::Paragraph(paragraph.runs));
            return;
        }
        let ordered = bullet == Bullet::Number;
        self.count = if ordered && paragraph.level == 0 { self.count.saturating_add(1) } else { self.count };
        let number = if ordered && paragraph.level == 0 { self.count } else { 1 };
        flow.line(ListLine { level: paragraph.level, ordered, number, runs: paragraph.runs });
    }

    fn picture(&mut self, alt: &str) {
        if self.budget.block() {
            let mut runs = Runs::new();
            self.budget.picture(&mut runs, alt);
            self.flow.push(Block::Paragraph(runs));
        }
    }

    fn end_cell(&mut self) {
        let fits = self.budget.cell();
        let mut runs = Runs::new();
        flatten(std::mem::take(&mut self.cell).finish(), &mut runs);
        match &mut self.grid {
            Some(grid) if fits && grid.row.len() < MAX_TABLE_COLUMNS => grid.row.push(runs),
            _ => self.budget.truncated = true,
        }
    }

    fn end_row(&mut self) {
        if let Some(grid) = &mut self.grid {
            let row = std::mem::take(&mut grid.row);
            if grid.rows.len() < MAX_TABLE_ROWS {
                grid.rows.push(row);
            } else {
                self.budget.truncated = true;
            }
        }
    }

    fn open(&mut self, tag: &Tag, xml: &mut Xml) -> Result<bool, Trouble> {
        match tag.name().as_str() {
            "sld" => self.hidden = matches!(tag.attr("show").as_deref(), Some("0" | "false")),
            "sp" => {
                self.role = Role::Plain;
                self.count = 0;
            }
            "graphicFrame" => self.role = Role::Plain,
            "ph" => self.role = role(tag),
            "p" => self.paragraph = Some(Paragraph::default()),
            "pPr" => {
                if let Some(paragraph) = &mut self.paragraph {
                    paragraph.level = tag.attr("lvl").and_then(|level| level.parse().ok()).unwrap_or(0).min(MAX_LEVEL);
                }
            }
            "buNone" | "buChar" | "buAutoNum" | "buBlip" => {
                if let Some(paragraph) = &mut self.paragraph {
                    paragraph.bullet = Some(match tag.name().as_str() {
                        "buNone" => Bullet::Off,
                        "buAutoNum" => Bullet::Number,
                        _ => Bullet::Dot,
                    });
                }
            }
            "r" | "fld" => (self.style, self.link) = Default::default(),
            "rPr" => {
                self.style = Style {
                    bold: flag(tag, "b"),
                    italic: flag(tag, "i"),
                    strike: tag.attr("strike").is_some_and(|strike| strike != "noStrike"),
                    code: false,
                };
            }
            "hlinkClick" => {
                let relation = tag.relation().and_then(|id| self.relations.get(&id)).filter(|relation| relation.external);
                self.link = relation.and_then(|relation| links::web(&relation.target));
            }
            "br" => self.text("\n"),
            "t" => return Ok(true),
            "pic" => {
                self.role = Role::Plain;
                self.picture(&read_picture(xml)?);
            }
            "tbl" => self.grid = Some(Grid::default()),
            "Fallback" | "endParaRPr" | "lstStyle" | "extLst" => xml.skip()?,
            _ => {}
        }
        Ok(false)
    }

    fn close(&mut self, name: &str) {
        match name {
            "p" => self.end_paragraph(),
            "tc" => self.end_cell(),
            "tr" => self.end_row(),
            "tbl" => {
                if let Some(block) = self.grid.take().and_then(|grid| table(grid.rows))
                    && self.budget.block()
                {
                    self.flow.push(block);
                }
            }
            _ => {}
        }
    }
}

fn read_picture(xml: &mut Xml) -> Result<String, Trouble> {
    let (mut depth, mut alt) = (1, String::new());
    while depth > 0 {
        match xml.next()? {
            Node::Open(tag) => {
                depth += 1;
                if tag.name() == "cNvPr" {
                    alt = tag.attr("descr").unwrap_or_default();
                }
            }
            Node::Close(_) => depth -= 1,
            Node::Text(_) => {}
            Node::End => return Err(Trouble::Broken),
        }
    }
    Ok(alt)
}

fn read_slide(bytes: &[u8], relations: &HashMap<String, Relation>, number: usize, budget: &mut Budget) -> Result<Slide, Trouble> {
    let mut xml = Xml::new(bytes)?;
    let mut reader = Reader {
        relations,
        budget,
        flow: Flow::default(),
        cell: Flow::default(),
        grid: None,
        title: Runs::new(),
        role: Role::Plain,
        paragraph: None,
        count: 0,
        style: Style::default(),
        link: None,
        hidden: false,
    };
    let mut in_text = false;
    loop {
        match xml.next()? {
            Node::Open(tag) => in_text = reader.open(&tag, &mut xml)?,
            Node::Text(text) => {
                if in_text {
                    reader.text(&text);
                }
            }
            Node::Close(name) => {
                in_text = false;
                reader.close(&name);
            }
            Node::End => break,
        }
    }
    Ok(Slide { number, hidden: reader.hidden, title: plain(&reader.title), blocks: chunk_lists(reader.flow.finish()) })
}

pub fn read(archive: &Archive, part: &str, presentation: &[u8]) -> Result<Model, Trouble> {
    let relations = archive.relations(part)?;
    let mut order = Vec::new();
    let mut budget = Budget::default();
    let mut xml = Xml::new(presentation)?;
    loop {
        match xml.next()? {
            Node::Open(tag) if tag.name() == "sldId" => match tag.relation() {
                Some(id) if order.len() < MAX_SLIDES => order.push(id),
                Some(_) => budget.truncated = true,
                None => {}
            },
            Node::End => break,
            _ => {}
        }
    }
    let mut slides = Vec::new();
    for (index, id) in order.iter().enumerate() {
        if budget.spent() {
            budget.truncated = true;
            break;
        }
        let relation = relations.get(id).filter(|relation| !relation.external).ok_or(Trouble::Broken)?;
        let bytes = archive.required(&relation.target)?;
        let links = archive.relations(&relation.target)?;
        slides.push(read_slide(&bytes, &links, index + 1, &mut budget)?);
    }
    Ok(Model::Slides { slides, truncated: budget.truncated })
}
