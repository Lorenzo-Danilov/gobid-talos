use super::{
    entities::decode,
    links,
    model::{Block, Budget, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, Model, Runs, Style, chunk_lists, flatten, shows, table},
};

const MAX_FRAMES: usize = 48;
const MAX_INLINE: usize = 64;
const MAX_UNCLOSED: usize = 100;
const RAW: &[&str] = &["script", "style", "title", "textarea", "iframe", "noembed", "noframes", "xmp"];
const UNSEEN: &[&str] =
    &["template", "svg", "math", "object", "select", "audio", "video", "canvas", "applet", "map", "datalist", "frameset"];
const VOID: &[&str] = &["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"];
const BREAKS: &[&str] = &[
    "address", "article", "aside", "body", "caption", "center", "dd", "details", "dialog", "div", "dl", "dt", "fieldset", "figcaption",
    "figure", "footer", "form", "head", "header", "hgroup", "html", "legend", "main", "nav", "noscript", "optgroup", "option", "p", "search",
    "section", "summary", "tbody", "tfoot", "thead",
];

struct Tag<'a> {
    name: String,
    attributes: &'a str,
    closing: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Root,
    Quote,
    List(bool, u32),
    Item,
    Table,
    Row,
    Cell,
}

struct Frame {
    kind: Kind,
    blocks: Vec<Block>,
    items: Vec<Vec<Block>>,
    rows: Vec<Vec<Runs>>,
    row: Vec<Runs>,
}

struct Inline {
    name: String,
    link: Option<String>,
}

struct Page {
    budget: Budget,
    frames: Vec<Frame>,
    inline: Vec<Inline>,
    runs: Runs,
    space: bool,
    heading: Option<u8>,
    code: Option<String>,
}

fn attribute(attributes: &str, wanted: &str) -> Option<String> {
    let mut rest = attributes;
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == '/');
        if rest.is_empty() {
            return None;
        }
        let first = rest.chars().next().map_or(0, char::len_utf8);
        let name_end = rest[first..].find(|c: char| c.is_ascii_whitespace() || matches!(c, '=' | '/')).map_or(rest.len(), |at| at + first);
        let name = &rest[..name_end];
        rest = rest[name_end..].trim_start();
        let mut value = "";
        if let Some(after) = rest.strip_prefix('=') {
            let after = after.trim_start();
            let quote = after.chars().next().filter(|c| matches!(c, '"' | '\''));
            let body = if quote.is_some() { &after[1..] } else { after };
            let end = match quote {
                Some(quote) => body.find(quote),
                None => body.find(|c: char| c.is_ascii_whitespace()),
            }
            .unwrap_or(body.len());
            value = &body[..end];
            rest = &body[end..];
            if quote.is_some() {
                rest = rest.get(1..).unwrap_or("");
            }
        }
        if name.eq_ignore_ascii_case(wanted) {
            return Some(decode(value));
        }
    }
}

fn tag_at(text: &str) -> Option<(Tag<'_>, usize)> {
    let bytes = text.as_bytes();
    let closing = bytes.get(1) == Some(&b'/');
    let start = if closing { 2 } else { 1 };
    if !bytes.get(start)?.is_ascii_alphabetic() {
        return None;
    }
    let name_end = start + bytes[start..].iter().position(|b| b.is_ascii_whitespace() || matches!(b, b'>' | b'/'))?;
    let (mut at, mut quote) = (name_end, None);
    let mut last = b' ';
    while let Some(byte) = bytes.get(at) {
        match quote {
            Some(open) if open == *byte => quote = None,
            Some(_) => {}
            None if *byte == b'>' => {
                let name = text[start..name_end].to_ascii_lowercase();
                return Some((Tag { name, attributes: &text[name_end..at], closing }, at + 1));
            }
            None if matches!(byte, b'"' | b'\'') && last == b'=' => quote = Some(*byte),
            None => {}
        }
        if !byte.is_ascii_whitespace() {
            last = *byte;
        }
        at += 1;
    }
    None
}

fn find_close(text: &str, name: &str) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut from = 0;
    while let Some(at) = text[from..].find("</").map(|at| at + from) {
        let end = at + 2 + name.len();
        if bytes.get(at + 2..end).is_some_and(|found| found.eq_ignore_ascii_case(name.as_bytes()))
            && bytes.get(end).is_none_or(|b| b.is_ascii_whitespace() || matches!(b, b'>' | b'/'))
        {
            return Some(at);
        }
        from = at + 2;
    }
    None
}

impl Frame {
    fn new(kind: Kind) -> Self {
        Self { kind, blocks: Vec::new(), items: Vec::new(), rows: Vec::new(), row: Vec::new() }
    }
}

impl Page {
    fn style(&self) -> (Style, Option<String>) {
        let mut style = Style::default();
        let mut link = None;
        for open in &self.inline {
            match open.name.as_str() {
                "b" | "strong" => style.bold = true,
                "i" | "em" | "cite" | "var" | "dfn" => style.italic = true,
                "s" | "del" | "strike" => style.strike = true,
                "code" | "kbd" | "samp" | "tt" => style.code = true,
                "a" => link.clone_from(&open.link),
                _ => {}
            }
        }
        (style, link)
    }

    fn text(&mut self, raw: &str) {
        let text = decode(raw);
        if let Some(code) = &mut self.code {
            self.budget.push(code, &text);
            return;
        }
        let mut words = String::with_capacity(text.len());
        for c in text.chars() {
            if matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{c}') {
                self.space = true;
                continue;
            }
            if std::mem::take(&mut self.space) && !(words.is_empty() && self.at_start()) {
                words.push(' ');
            }
            words.push(c);
        }
        if words.is_empty() {
            return;
        }
        let (style, link) = self.style();
        self.budget.append(&mut self.runs, &words, style, link.as_deref());
    }

    fn at_start(&self) -> bool {
        self.runs.last().is_none_or(|run| run.text.ends_with('\n'))
    }

    fn place(&mut self, block: Block) {
        if self.budget.block()
            && let Some(frame) = self.frames.iter_mut().rev().find(|frame| !matches!(frame.kind, Kind::List(..) | Kind::Table | Kind::Row))
        {
            frame.blocks.push(block);
        }
    }

    fn flush(&mut self) {
        self.space = false;
        let runs = std::mem::take(&mut self.runs);
        if !shows(&runs) {
            return;
        }
        let block = match self.heading {
            Some(level) => Block::Heading(level, runs),
            None => Block::Paragraph(runs),
        };
        self.place(block);
    }

    fn open(&mut self, kind: Kind) {
        self.flush();
        if self.frames.len() < MAX_FRAMES {
            self.frames.push(Frame::new(kind));
        } else {
            self.budget.truncated = true;
        }
    }

    fn close_top(&mut self) {
        self.flush();
        if self.frames.len() < 2 {
            return;
        }
        let Some(frame) = self.frames.pop() else {
            return;
        };
        match frame.kind {
            Kind::Root => {}
            Kind::Quote => {
                if !frame.blocks.is_empty() {
                    self.place(Block::Quote(frame.blocks));
                }
            }
            Kind::List(ordered, start) => {
                if !frame.items.is_empty() {
                    self.place(Block::List { ordered, start, items: frame.items });
                }
            }
            Kind::Item => {
                if let Some(list) = self.frames.last_mut()
                    && !frame.blocks.is_empty()
                {
                    match list.kind {
                        Kind::List(..) => list.items.push(frame.blocks),
                        _ => list.blocks.extend(frame.blocks),
                    }
                }
            }
            Kind::Table => {
                if let Some(block) = table(frame.rows) {
                    self.place(block);
                }
            }
            Kind::Row => {
                if let Some(table) = self.frames.last_mut()
                    && !frame.row.is_empty()
                {
                    if table.rows.len() < MAX_TABLE_ROWS {
                        table.rows.push(frame.row);
                    } else {
                        self.budget.truncated = true;
                    }
                }
            }
            Kind::Cell => {
                let fits = self.budget.cell();
                if let Some(row) = self.frames.last_mut() {
                    if fits && row.row.len() < MAX_TABLE_COLUMNS {
                        let mut runs = Runs::new();
                        flatten(frame.blocks, &mut runs);
                        row.row.push(runs);
                    } else {
                        self.budget.truncated = true;
                    }
                }
            }
        }
    }

    fn close_to(&mut self, wanted: impl Fn(Kind) -> bool, walls: impl Fn(Kind) -> bool) -> bool {
        for at in (1..self.frames.len()).rev() {
            let kind = self.frames[at].kind;
            if wanted(kind) {
                while self.frames.len() > at {
                    self.close_top();
                }
                return true;
            }
            if walls(kind) {
                return false;
            }
        }
        false
    }

    fn start(&mut self, tag: &Tag) {
        let is_list = |kind| matches!(kind, Kind::List(..));
        let is_table = |kind| kind == Kind::Table;
        match tag.name.as_str() {
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                self.flush();
                self.heading = tag.name[1..].parse().ok();
            }
            "br" => {
                if let Some(code) = &mut self.code {
                    code.push('\n');
                } else {
                    self.space = false;
                    let (style, _) = self.style();
                    self.budget.append(&mut self.runs, "\n", style, None);
                }
            }
            "hr" => {
                self.flush();
                self.place(Block::Rule);
            }
            "pre" | "listing" => {
                self.flush();
                self.code = Some(String::new());
            }
            "img" => {
                let alt = attribute(tag.attributes, "alt").unwrap_or_default();
                if std::mem::take(&mut self.space) && !self.at_start() {
                    self.budget.append(&mut self.runs, " ", Style::default(), None);
                }
                self.budget.picture(&mut self.runs, &alt);
            }
            "blockquote" => self.open(Kind::Quote),
            "ul" | "menu" | "dir" => self.open(Kind::List(false, 1)),
            "ol" => {
                let start = attribute(tag.attributes, "start").and_then(|start| start.trim().parse().ok()).unwrap_or(1);
                self.open(Kind::List(true, start));
            }
            "li" => {
                self.close_to(|kind| kind == Kind::Item, |kind| is_list(kind) || kind == Kind::Cell);
                if self.frames.last().is_some_and(|frame| is_list(frame.kind)) {
                    self.open(Kind::Item);
                } else {
                    self.flush();
                }
            }
            "table" => self.open(Kind::Table),
            "tr" => {
                self.close_to(|kind| kind == Kind::Row, is_table);
                if self.frames.last().is_some_and(|frame| is_table(frame.kind)) {
                    self.open(Kind::Row);
                }
            }
            "td" | "th" => {
                self.close_to(|kind| kind == Kind::Cell, |kind| is_table(kind) || kind == Kind::Row);
                if self.frames.last().is_some_and(|frame| is_table(frame.kind)) {
                    self.open(Kind::Row);
                }
                if self.frames.last().is_some_and(|frame| frame.kind == Kind::Row) {
                    self.open(Kind::Cell);
                }
            }
            name if BREAKS.contains(&name) => self.flush(),
            name if VOID.contains(&name) => {}
            name => {
                if name == "a" {
                    self.inline.retain(|open| open.name != "a");
                }
                if self.inline.len() < MAX_INLINE {
                    let link = (name == "a").then(|| attribute(tag.attributes, "href").and_then(|href| links::page(&href))).flatten();
                    self.inline.push(Inline { name: name.to_owned(), link });
                }
            }
        }
    }

    fn end(&mut self, name: &str) {
        let wall = |kind| matches!(kind, Kind::Cell | Kind::Table);
        match name {
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                self.flush();
                self.heading = None;
            }
            "pre" | "listing" => {
                if let Some(code) = self.code.take()
                    && !code.trim().is_empty()
                {
                    self.place(Block::Code(code.trim_matches('\n').to_owned()));
                }
            }
            "blockquote" => {
                self.close_to(|kind| kind == Kind::Quote, wall);
            }
            "ul" | "menu" | "dir" | "ol" => {
                self.close_to(|kind| matches!(kind, Kind::List(..)), wall);
            }
            "li" => {
                self.close_to(|kind| kind == Kind::Item, |kind| wall(kind) || matches!(kind, Kind::List(..)));
            }
            "td" | "th" => {
                self.close_to(|kind| kind == Kind::Cell, |kind| kind == Kind::Table);
            }
            "tr" => {
                self.close_to(|kind| kind == Kind::Row, |kind| kind == Kind::Table);
            }
            "table" => {
                self.close_to(|kind| kind == Kind::Table, |_| false);
            }
            name if BREAKS.contains(&name) => self.flush(),
            name => {
                if let Some(at) = self.inline.iter().rposition(|open| open.name == name) {
                    self.inline.remove(at);
                }
            }
        }
    }

    fn finish(mut self) -> Model {
        if self.code.is_some() {
            self.end("pre");
        }
        while self.frames.len() > 1 {
            self.close_top();
        }
        self.flush();
        let blocks = self.frames.pop().map(|frame| frame.blocks).unwrap_or_default();
        Model::Document { blocks: chunk_lists(blocks), truncated: self.budget.truncated }
    }
}

pub fn read(text: &str) -> Model {
    let mut page = Page {
        budget: Budget::default(),
        frames: vec![Frame::new(Kind::Root)],
        inline: Vec::new(),
        runs: Runs::new(),
        space: false,
        heading: None,
        code: None,
    };
    let mut rest = text;
    let mut unseen: Option<(String, usize)> = None;
    let mut unclosed = 0;
    while !rest.is_empty() {
        if page.budget.spent() {
            page.budget.truncated = true;
            break;
        }
        let at = rest.find('<').unwrap_or(rest.len());
        if at > 0 {
            if unseen.is_none() {
                page.text(&rest[..at]);
            }
            rest = &rest[at..];
            continue;
        }
        if let Some(comment) = rest.strip_prefix("<!--") {
            rest = comment.find("-->").map_or("", |end| &comment[end + 3..]);
            continue;
        }
        if rest.starts_with("<!") || rest.starts_with("<?") {
            rest = rest.find('>').map_or("", |end| &rest[end + 1..]);
            continue;
        }
        let Some((tag, size)) = tag_at(rest) else {
            unclosed += usize::from(rest[1..].starts_with(|c: char| c == '/' || c.is_ascii_alphabetic()));
            if unclosed > MAX_UNCLOSED {
                page.budget.truncated = true;
                break;
            }
            if unseen.is_none() {
                page.text("<");
            }
            rest = &rest[1..];
            continue;
        };
        let alone = tag.attributes.trim_end().ends_with('/');
        rest = &rest[size..];
        if !tag.closing && RAW.contains(&tag.name.as_str()) {
            rest = find_close(rest, &tag.name).map_or("", |end| &rest[end..]);
            continue;
        }
        if let Some((name, depth)) = &mut unseen {
            if *name == tag.name && !alone {
                *depth = if tag.closing { *depth - 1 } else { *depth + 1 };
                if *depth == 0 {
                    unseen = None;
                }
            }
            continue;
        }
        if RAW.contains(&tag.name.as_str()) {
            continue;
        }
        if UNSEEN.contains(&tag.name.as_str()) {
            if !tag.closing && !alone {
                unseen = Some((tag.name, 1));
            }
            continue;
        }
        if tag.closing {
            page.end(&tag.name);
        } else {
            page.start(&tag);
        }
    }
    page.finish()
}
