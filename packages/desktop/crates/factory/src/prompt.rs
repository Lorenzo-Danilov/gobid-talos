use crate::memory::Shelf;
use crate::model::{Company, Factory, Role, Step, Target, Workflow};
use crate::task::Task;

pub const SAID: &str = "# What the person says to you";
const LEARN: &str = "If you find a fact everyone here should know from now on, put it on a line of its own: [factory: learned the fact]. The person decides if it stays.";

pub fn prompt(
    company: &Company,
    factory: &Factory,
    flow: &Workflow,
    step: &Step,
    role: &Role,
    task: &Task,
) -> String {
    let who = [
        Some(format!(
            "You are \"{}\", an agent of the \"{}\" factory of this project.",
            role.name, factory.title
        )),
        fact("What this factory is for", &factory.goal),
        fact("What you do", &role.does),
        fact("What you never do", &role.never),
    ];
    let work = [
        Some(format!("# {}", task.title)),
        some(&task.brief),
        Some(format!(
            "This is the step \"{}\" of \"{}\" ({}).",
            step.title, flow.name, flow.does
        )),
        some(&step.guide),
    ];
    let rules = [
        (step.reads_only || !role.edits)
            .then(|| "Do not change any file in this step: read, think and report.".to_string()),
        step.asks
            .as_ref()
            .map(|asks| format!("This step needs the person's yes: {asks}.")),
    ];
    let sections = [
        join(who),
        titled("Your guide", &role.guide),
        titled("What this company remembers", &memory(company)),
        join(work),
        titled("What came before", &notes(task)),
        titled("What to use", &uses(company, factory, step)),
        join(rules),
        LEARN.to_string(),
        ending(step),
    ];
    sections
        .into_iter()
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

pub fn brief(company: &Company, place: Option<(&Factory, &Role)>) -> String {
    let sections = match place {
        Some((factory, role)) => [
            join([
                Some(format!(
                    "You are \"{}\", an agent of the \"{}\" factory of this project.",
                    role.name, factory.title
                )),
                fact("What this factory is for", &factory.goal),
                fact("What you do", &role.does),
                fact("What you never do", &role.never),
            ]),
            titled("Your guide", &role.guide),
            titled("What this company remembers", &memory(company)),
            if role.edits {
                String::new()
            } else {
                "Do not change any file unless the person asks for it here.".to_string()
            },
        ],
        None => [
            "You help the person who runs this project. They see its agents as a company."
                .to_string(),
            titled("Who works here", &everyone(company)),
            titled("What this company remembers", &memory(company)),
            "When the work belongs to one of these agents, say who and what to ask them."
                .to_string(),
        ],
    };
    sections
        .into_iter()
        .chain([
            "The person writes to you directly, outside the board. Answer in a few lines."
                .to_string(),
            LEARN.to_string(),
            SAID.to_string(),
        ])
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

pub fn answered(step: &Step, answer: &str) -> String {
    format!("{}\n\n{}", answer.trim(), ending(step))
}

fn ending(step: &Step) -> String {
    let ways = step.next.iter().map(|next| {
        let mark = match &next.to {
            Target::End => "[factory: end]".to_string(),
            Target::Step(id) => format!("[factory: next {id}]"),
        };
        if next.when.is_empty() {
            format!("- {mark} when your work is done")
        } else {
            format!("- {mark} {}", next.when)
        }
    });
    let others = [
        "- [factory: ask your question] when only the person can decide",
        "- [factory: failed the reason] when you cannot go on",
    ];
    std::iter::once(
        "Say what you did in a few lines. The last line of your reply must be exactly one of these:"
            .to_string(),
    )
    .chain(ways)
    .chain(others.map(str::to_string))
    .collect::<Vec<_>>()
    .join("\n")
}

fn memory(company: &Company) -> String {
    let lines = |shelf: Shelf| {
        let known = company.brain.get(&shelf).into_iter().flatten();
        known
            .map(|line| format!("- {line}"))
            .collect::<Vec<_>>()
            .join("\n")
    };
    [
        lines(Shelf::Learnings),
        titled("The business", &lines(Shelf::Business)),
        titled("The customers", &lines(Shelf::Customers)),
        titled("How we write", &lines(Shelf::Voice)),
    ]
    .into_iter()
    .filter(|text| !text.is_empty())
    .collect::<Vec<_>>()
    .join("\n\n")
}

fn everyone(company: &Company) -> String {
    company
        .factories()
        .flat_map(|factory| {
            factory
                .roles
                .iter()
                .map(move |role| format!("- {} ({}): {}", role.name, factory.title, role.does))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn uses(company: &Company, factory: &Factory, step: &Step) -> String {
    step.uses
        .iter()
        .filter_map(|id| company.extension(factory, id))
        .map(|extension| format!("- {}: {}", extension.name, extension.does))
        .collect::<Vec<_>>()
        .join("\n")
}

fn notes(task: &Task) -> String {
    task.notes
        .iter()
        .map(|note| format!("## {}\n\n{}", note.from, note.text))
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn fact(name: &str, value: &str) -> Option<String> {
    (!value.is_empty()).then(|| format!("{name}: {value}"))
}

fn some(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| value.to_string())
}

fn titled(title: &str, text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    format!("# {title}\n\n{text}")
}

fn join<const N: usize>(parts: [Option<String>; N]) -> String {
    parts.into_iter().flatten().collect::<Vec<_>>().join("\n")
}
