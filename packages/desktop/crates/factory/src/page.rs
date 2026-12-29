#[derive(Debug, Clone, Default, PartialEq)]
pub struct Page {
    pub facts: Vec<(String, String)>,
    pub body: Vec<String>,
    pub has_header: bool,
}

impl Page {
    pub fn parse(text: &str) -> Self {
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        let lines: Vec<&str> = text.lines().collect();
        let end = match lines.first() {
            Some(first) if first.trim_end() == "---" => lines
                .iter()
                .skip(1)
                .position(|line| line.trim_end() == "---")
                .map(|at| at + 1),
            _ => None,
        };
        let Some(end) = end else {
            return Self {
                body: lines.iter().map(|line| line.to_string()).collect(),
                ..Self::default()
            };
        };
        let facts = lines[1..end]
            .iter()
            .filter(|line| !line.trim().is_empty())
            .map(|line| match line.split_once(':') {
                Some((key, value)) => (key.trim().to_lowercase(), value.trim().to_string()),
                None => (line.trim().to_lowercase(), String::new()),
            })
            .collect();
        Self {
            facts,
            body: lines[end + 1..]
                .iter()
                .map(|line| line.to_string())
                .collect(),
            has_header: true,
        }
    }

    pub fn fact(&self, key: &str) -> Option<&str> {
        self.facts
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.as_str())
            .filter(|value| !value.is_empty())
    }

    pub fn text(&self, key: &str) -> String {
        self.fact(key).unwrap_or_default().to_string()
    }

    pub fn yes(&self, key: &str) -> bool {
        self.fact(key)
            .is_some_and(|value| value.eq_ignore_ascii_case("yes"))
    }

    pub fn list(&self, key: &str) -> Vec<String> {
        self.fact(key).map(names).unwrap_or_default()
    }

    pub fn marked_lines(&self) -> Vec<(&str, bool)> {
        let mut fence: Option<&str> = None;
        let mut comment = false;
        self.body
            .iter()
            .map(|line| {
                let visible = Self::visible(line, &mut fence, &mut comment);
                (line.as_str(), visible)
            })
            .collect()
    }

    fn visible(line: &str, fence: &mut Option<&'static str>, comment: &mut bool) -> bool {
        let start = line.trim_start();
        if *comment {
            *comment = !line.contains("-->");
            return false;
        }
        if let Some(mark) = *fence {
            if start.starts_with(mark) {
                *fence = None;
            }
            return false;
        }
        if let Some(mark) = ["```", "~~~"]
            .into_iter()
            .find(|mark| start.starts_with(mark))
        {
            *fence = Some(mark);
            return false;
        }
        if start.starts_with("<!--") {
            *comment = !line.contains("-->");
            return false;
        }
        true
    }
}

pub fn names(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(slug)
        .filter(|name| !name.is_empty())
        .collect()
}

pub fn slug(value: &str) -> String {
    let text = value.trim().to_lowercase();
    let rest = text.trim_start_matches(|c: char| c.is_ascii_digit());
    let title = if rest.len() < text.len() && rest.starts_with(['.', ')']) {
        &rest[1..]
    } else {
        text.as_str()
    };
    title
        .split(|c: char| !c.is_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}
