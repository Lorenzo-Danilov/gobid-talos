import { escapeXml } from "../core/text.js";
import type { ChatExportLabels, ExportedEntry } from "./chat-export.js";

const POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const STYLE = `
:root { color-scheme: light dark; --page: #f6f7f9; --card: #ffffff; --ink: #1d2430; --soft: #5b6676; --line: #dce1e8; --user: #e8f0fe; --bad: #b3261e; }
@media (prefers-color-scheme: dark) { :root { --page: #12161c; --card: #1a2029; --ink: #e6eaf0; --soft: #9aa6b6; --line: #2c3542; --user: #1f2c42; --bad: #ff8a80; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--ink); font: 16px/1.55 system-ui, sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 32px 16px 64px; }
h1 { font-size: 1.5rem; margin: 0 0 4px; overflow-wrap: anywhere; }
h2 { font-size: .85rem; margin: 0 0 6px; color: var(--soft); }
.when { color: var(--soft); margin: 0 0 24px; }
section, details { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; margin: 0 0 12px; }
section.user { background: var(--user); }
.text { white-space: pre-wrap; overflow-wrap: anywhere; }
summary { cursor: pointer; font-weight: 600; overflow-wrap: anywhere; }
details.failed summary { color: var(--bad); }
pre { margin: 10px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.5 ui-monospace, monospace; }
.note { color: var(--soft); margin: 8px 0 0; }
`;

function encoded(value: unknown): string {
  return escapeXml(String(value ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")).replaceAll("'", "&#39;");
}

function imageNote(entry: ExportedEntry, labels: ChatExportLabels): string {
  return typeof entry["images"] === "number" ? `<p class="note">${encoded(labels.images(entry["images"]))}</p>` : "";
}

function entryHtml(entry: ExportedEntry, labels: ChatExportLabels): string {
  if (entry.kind === "user" || entry.kind === "assistant") {
    const name = entry.kind === "user" ? labels.user : labels.assistant;
    return `<section class="${entry.kind}"><h2>${encoded(name)}</h2><div class="text">${encoded(entry["text"])}</div>${imageNote(entry, labels)}</section>`;
  }
  if (entry.kind === "tool_call") {
    return `<details><summary>${encoded(labels.tool)}: ${encoded(entry["name"])}</summary><pre>${encoded(JSON.stringify(entry["input"], null, 2))}</pre></details>`;
  }
  const failed = entry["isError"] === true;
  return `<details${failed ? ' class="failed" open' : ""}><summary>${encoded(failed ? labels.failed : labels.result)}</summary><pre>${encoded(entry["output"])}</pre>${imageNote(entry, labels)}</details>`;
}

export function renderChatHtml(title: string, entries: readonly ExportedEntry[], labels: ChatExportLabels, language: string, now: Date): string {
  return [
    "<!doctype html>",
    `<html lang="${encoded(language)}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    `<title>${encoded(title)}</title>`,
    `<style>${STYLE}</style>`,
    "</head>",
    "<body><main>",
    `<h1>${encoded(title)}</h1>`,
    `<p class="when">${encoded(now.toISOString().slice(0, 16).replace("T", " "))} UTC</p>`,
    ...entries.map(entry => entryHtml(entry, labels)),
    "</main></body>",
    "</html>",
  ].join("\n") + "\n";
}
