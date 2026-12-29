use serde_json::{Value, json};

use crate::model::{Role, Workflow};
use crate::page::Page;

type Pages = &'static [(&'static str, &'static str)];

const AGENTS: Pages = &[
    (
        "meeting-prep",
        include_str!("../market/agents/meeting-prep.md"),
    ),
    (
        "mail-sorter",
        include_str!("../market/agents/mail-sorter.md"),
    ),
    (
        "weekly-report",
        include_str!("../market/agents/weekly-report.md"),
    ),
    (
        "customer-ear",
        include_str!("../market/agents/customer-ear.md"),
    ),
    (
        "launch-desk",
        include_str!("../market/agents/launch-desk.md"),
    ),
    (
        "price-keeper",
        include_str!("../market/agents/price-keeper.md"),
    ),
    ("bug-finder", include_str!("../market/agents/bug-finder.md")),
    (
        "speed-coach",
        include_str!("../market/agents/speed-coach.md"),
    ),
    (
        "security-eye",
        include_str!("../market/agents/security-eye.md"),
    ),
    (
        "access-guide",
        include_str!("../market/agents/access-guide.md"),
    ),
    ("translator", include_str!("../market/agents/translator.md")),
    ("data-clerk", include_str!("../market/agents/data-clerk.md")),
    (
        "report-charts",
        include_str!("../market/agents/report-charts.md"),
    ),
];

const TEAMS: &[(&str, Pages)] = &[
    (
        "back-office",
        &[
            (
                "factory.json",
                include_str!("../starter/departments/back-office/factory.json"),
            ),
            (
                "roles/audit.md",
                include_str!("../starter/departments/back-office/roles/audit.md"),
            ),
            (
                "roles/numbers.md",
                include_str!("../starter/departments/back-office/roles/numbers.md"),
            ),
            (
                "roles/papers.md",
                include_str!("../starter/departments/back-office/roles/papers.md"),
            ),
            (
                "workflows/match.md",
                include_str!("../starter/departments/back-office/workflows/match.md"),
            ),
        ],
    ),
    (
        "content",
        &[
            (
                "factory.json",
                include_str!("../starter/departments/content/factory.json"),
            ),
            (
                "roles/editor.md",
                include_str!("../starter/departments/content/roles/editor.md"),
            ),
            (
                "roles/scout.md",
                include_str!("../starter/departments/content/roles/scout.md"),
            ),
            (
                "roles/writer.md",
                include_str!("../starter/departments/content/roles/writer.md"),
            ),
            (
                "workflows/page.md",
                include_str!("../starter/departments/content/workflows/page.md"),
            ),
        ],
    ),
    (
        "outbound",
        &[
            (
                "factory.json",
                include_str!("../starter/departments/outbound/factory.json"),
            ),
            (
                "roles/first-notes.md",
                include_str!("../starter/departments/outbound/roles/first-notes.md"),
            ),
            (
                "roles/lists.md",
                include_str!("../starter/departments/outbound/roles/lists.md"),
            ),
            (
                "roles/research.md",
                include_str!("../starter/departments/outbound/roles/research.md"),
            ),
            (
                "workflows/first-note.md",
                include_str!("../starter/departments/outbound/workflows/first-note.md"),
            ),
        ],
    ),
    (
        "support",
        &[
            (
                "factory.json",
                include_str!("../starter/departments/support/factory.json"),
            ),
            (
                "roles/checker.md",
                include_str!("../starter/departments/support/roles/checker.md"),
            ),
            (
                "roles/email.md",
                include_str!("../starter/departments/support/roles/email.md"),
            ),
            (
                "roles/triage.md",
                include_str!("../starter/departments/support/roles/triage.md"),
            ),
            (
                "workflows/answer.md",
                include_str!("../starter/departments/support/workflows/answer.md"),
            ),
        ],
    ),
    (
        "finance",
        &[
            (
                "factory.json",
                include_str!("../market/teams/finance/factory.json"),
            ),
            (
                "roles/bookkeeper.md",
                include_str!("../market/teams/finance/roles/bookkeeper.md"),
            ),
            (
                "roles/budget-check.md",
                include_str!("../market/teams/finance/roles/budget-check.md"),
            ),
            (
                "roles/invoices.md",
                include_str!("../market/teams/finance/roles/invoices.md"),
            ),
            (
                "workflows/month-end.md",
                include_str!("../market/teams/finance/workflows/month-end.md"),
            ),
        ],
    ),
    (
        "recruiting",
        &[
            (
                "factory.json",
                include_str!("../market/teams/recruiting/factory.json"),
            ),
            (
                "roles/fair-reader.md",
                include_str!("../market/teams/recruiting/roles/fair-reader.md"),
            ),
            (
                "roles/interview-kit.md",
                include_str!("../market/teams/recruiting/roles/interview-kit.md"),
            ),
            (
                "roles/job-writer.md",
                include_str!("../market/teams/recruiting/roles/job-writer.md"),
            ),
            (
                "workflows/open-role.md",
                include_str!("../market/teams/recruiting/workflows/open-role.md"),
            ),
        ],
    ),
    (
        "research",
        &[
            (
                "factory.json",
                include_str!("../market/teams/research/factory.json"),
            ),
            (
                "roles/brief-writer.md",
                include_str!("../market/teams/research/roles/brief-writer.md"),
            ),
            (
                "roles/skeptic.md",
                include_str!("../market/teams/research/roles/skeptic.md"),
            ),
            (
                "roles/source-finder.md",
                include_str!("../market/teams/research/roles/source-finder.md"),
            ),
            (
                "workflows/question.md",
                include_str!("../market/teams/research/workflows/question.md"),
            ),
        ],
    ),
];

pub fn team(id: &str) -> Option<Pages> {
    TEAMS
        .iter()
        .find_map(|(name, pages)| (*name == id).then_some(*pages))
}

pub fn market() -> Value {
    let agents: Vec<Value> = AGENTS.iter().map(|(id, text)| agent(id, text)).collect();
    let teams: Vec<Value> = TEAMS.iter().map(|(id, pages)| about(id, pages)).collect();
    json!({ "agents": agents, "teams": teams })
}

fn agent(id: &str, text: &str) -> Value {
    let page = Page::parse(text);
    let role = Role::from_page(id, &page);
    json!({
        "id": id,
        "name": role.name,
        "does": role.does,
        "never": role.never,
        "guide": role.guide,
        "edits": role.edits,
        "area": page.text("x-area"),
    })
}

fn about(id: &str, pages: Pages) -> Value {
    let settings: Value = pages
        .iter()
        .find(|(name, _)| *name == "factory.json")
        .and_then(|(_, text)| serde_json::from_str(text).ok())
        .unwrap_or_default();
    let within = |folder: &'static str| {
        pages.iter().filter_map(move |(name, text)| {
            let id = name.strip_prefix(folder)?.strip_suffix(".md")?;
            Some((id, Page::parse(text)))
        })
    };
    let agents: Vec<Value> = within("roles/")
        .map(|(id, page)| agent_line(&Role::from_page(id, &page)))
        .collect();
    let flows: Vec<Value> = within("workflows/")
        .map(|(id, page)| Workflow::from_page(id, &page))
        .map(|flow| json!({ "name": flow.name, "does": flow.does }))
        .collect();
    json!({
        "id": id,
        "title": settings["title"],
        "goal": settings["goal"],
        "agents": agents,
        "flows": flows,
    })
}

fn agent_line(role: &Role) -> Value {
    json!({ "id": role.id, "name": role.name, "does": role.does })
}
