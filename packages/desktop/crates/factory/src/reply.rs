use crate::model::{Step, Target};
use crate::page::slug;
use crate::task::Outcome;

const OPEN: &str = "[factory:";

const LEARNED: &str = "learned ";

pub fn learned(reply: &str) -> (String, Vec<String>) {
    let fact = |line: &str| {
        let said = mark(line)?;
        let head = said.get(..LEARNED.len())?;
        head.eq_ignore_ascii_case(LEARNED)
            .then(|| said[LEARNED.len()..].trim().to_string())
            .filter(|fact| !fact.is_empty())
    };
    let kept: Vec<&str> = reply.lines().filter(|line| fact(line).is_none()).collect();
    (kept.join("\n"), reply.lines().filter_map(fact).collect())
}

pub fn read_reply(step: &Step, reply: &str) -> (Outcome, String) {
    let text = reply.trim_end();
    let (before, last) = text.rsplit_once('\n').unwrap_or(("", text));
    match mark(last) {
        Some(said) => (outcome(step, said), before.trim().to_string()),
        None => (Outcome::Unclear, text.trim().to_string()),
    }
}

fn mark(line: &str) -> Option<&str> {
    let line = line.trim().trim_matches(['`', '*', '_']).trim();
    let head = line.get(..OPEN.len())?;
    head.eq_ignore_ascii_case(OPEN)
        .then(|| line[OPEN.len()..].strip_suffix(']'))?
        .map(str::trim)
}

fn outcome(step: &Step, said: &str) -> Outcome {
    let (word, rest) = said.split_once(char::is_whitespace).unwrap_or((said, ""));
    let rest = rest.trim();
    let to = match word.to_lowercase().as_str() {
        "ask" if !rest.is_empty() => return Outcome::Ask(rest.to_string()),
        "failed" => return Outcome::Failed(rest.to_string()),
        "end" => Target::End,
        "next" if slug(rest) == "end" => Target::End,
        "next" => Target::Step(slug(rest)),
        _ => return Outcome::Unclear,
    };
    if step.next.iter().any(|next| next.to == to) {
        Outcome::Next(to)
    } else {
        Outcome::Unclear
    }
}
