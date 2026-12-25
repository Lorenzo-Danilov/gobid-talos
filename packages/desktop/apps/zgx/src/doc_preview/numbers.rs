use std::collections::HashMap;

use chrono::{Duration, NaiveDate, NaiveDateTime, Timelike};

use super::{
    model::Trouble,
    xml::{Node, Xml},
};

const MAX_FORMATS: usize = 70_000;
const LAST_DAY: f64 = 2_958_466.0;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Format {
    #[default]
    Plain,
    Percent(usize),
    Date,
    Time,
    DateTime,
}

#[derive(Default)]
pub struct Formats {
    cells: Vec<Format>,
    from_1904: bool,
}

fn built_in(id: u32) -> Format {
    match id {
        9 => Format::Percent(0),
        10 => Format::Percent(2),
        14..=17 | 27..=31 | 36 | 50..=58 => Format::Date,
        18..=21 | 32..=35 | 45..=47 => Format::Time,
        22 => Format::DateTime,
        _ => Format::Plain,
    }
}

pub fn custom(code: &str) -> Format {
    let first = code.split(';').next().unwrap_or("");
    let (mut words, mut chars) = (String::new(), first.chars());
    let (mut quoted, mut bracket) = (false, None::<String>);
    while let Some(c) = chars.next() {
        if let Some(inside) = &mut bracket {
            if c == ']' {
                let inside = inside.to_ascii_lowercase();
                if !inside.is_empty() && inside.chars().all(|c| matches!(c, 'h' | 'm' | 's')) {
                    words.push_str(&inside);
                }
                bracket = None;
            } else {
                inside.push(c);
            }
            continue;
        }
        match c {
            '"' => quoted = !quoted,
            _ if quoted => {}
            '\\' | '_' | '*' => {
                chars.next();
            }
            '[' => bracket = Some(String::new()),
            c => words.push(c.to_ascii_lowercase()),
        }
    }
    let words = words.replace("general", "").replace("am/pm", "h").replace("a/p", "h");
    let date = words.contains(['y', 'd']) || (words.contains('m') && !words.contains(['h', 's', '0', '#']));
    let time = words.contains(['h', 's']);
    match (date, time) {
        (true, true) => Format::DateTime,
        (true, false) => Format::Date,
        (false, true) => Format::Time,
        _ if words.contains('%') => {
            let decimals = words.split_once('.').map_or(0, |(_, rest)| rest.chars().take_while(|c| matches!(c, '0' | '#')).count());
            Format::Percent(decimals.min(10))
        }
        _ => Format::Plain,
    }
}

impl Formats {
    pub fn read(bytes: &[u8]) -> Result<Self, Trouble> {
        let mut xml = Xml::new(bytes)?;
        let (mut codes, mut cells, mut in_cells) = (HashMap::<u32, Format>::new(), Vec::new(), false);
        loop {
            match xml.next()? {
                Node::Open(tag) => match tag.name().as_str() {
                    "numFmt" => {
                        if let (Some(id), Some(code)) = (tag.attr("numFmtId").and_then(|id| id.parse().ok()), tag.attr("formatCode"))
                            && codes.len() < MAX_FORMATS
                        {
                            codes.insert(id, custom(&code));
                        }
                    }
                    "cellXfs" => in_cells = true,
                    "xf" if in_cells && cells.len() < MAX_FORMATS => {
                        let id = tag.attr("numFmtId").and_then(|id| id.parse().ok()).unwrap_or(0);
                        cells.push(codes.get(&id).copied().unwrap_or_else(|| built_in(id)));
                    }
                    _ => {}
                },
                Node::Close(name) if name == "cellXfs" => in_cells = false,
                Node::End => return Ok(Self { cells, from_1904: false }),
                _ => {}
            }
        }
    }

    pub fn counted_from_1904(self, from_1904: bool) -> Self {
        Self { from_1904, ..self }
    }

    pub fn of(&self, style: usize) -> Format {
        self.cells.get(style).copied().unwrap_or_default()
    }

    fn moment(&self, serial: f64) -> Option<NaiveDateTime> {
        if !(0.0..LAST_DAY).contains(&serial) {
            return None;
        }
        let base = match self.from_1904 {
            true => NaiveDate::from_ymd_opt(1904, 1, 1)?,
            false if serial < 60.0 => NaiveDate::from_ymd_opt(1899, 12, 31)?,
            false => NaiveDate::from_ymd_opt(1899, 12, 30)?,
        };
        let seconds = (serial * 86_400.0).round() as i64;
        base.and_hms_opt(0, 0, 0)?.checked_add_signed(Duration::seconds(seconds))
    }

    pub fn show(&self, value: &str, format: Format) -> String {
        let Ok(number) = value.parse::<f64>() else {
            return value.to_owned();
        };
        let when = |pattern: &str| self.moment(number).map(|at| at.format(pattern).to_string());
        let shown = match format {
            Format::Plain => None,
            Format::Percent(decimals) => number.is_finite().then(|| format!("{:.decimals$}%", number * 100.0)),
            Format::Date => when("%Y-%m-%d"),
            Format::DateTime => when("%Y-%m-%d %H:%M"),
            Format::Time if number >= 1.0 => {
                let minutes = (number * 1_440.0).round();
                (number < LAST_DAY).then(|| format!("{}:{:02}", (minutes / 60.0).floor(), minutes % 60.0))
            }
            Format::Time => self.moment(number).map(|at| match at.second() {
                0 => at.format("%H:%M").to_string(),
                _ => at.format("%H:%M:%S").to_string(),
            }),
        };
        shown.unwrap_or_else(|| tidy(value, number))
    }
}

fn tidy(value: &str, number: f64) -> String {
    let digits = value.bytes().filter(u8::is_ascii_digit).count();
    if digits <= 15 && !value.contains(['e', 'E']) {
        return value.to_owned();
    }
    if !number.is_finite() {
        return value.to_owned();
    }
    let rounded = format!("{number:.14e}").parse::<f64>().unwrap_or(number);
    if rounded != 0.0 && !(1e-9..1e15).contains(&rounded.abs()) { format!("{rounded:e}") } else { rounded.to_string() }
}
