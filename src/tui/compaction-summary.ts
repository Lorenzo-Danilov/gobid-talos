import { isRecord, stringOrEmpty } from "../core/values.js";
import { tr } from "./i18n.js";
import { oneLine, plainText } from "./terminal-text.js";

export interface SummaryLine { readonly label: string; readonly text: string; readonly nested: boolean }
export interface SummaryHighlight { readonly label: string; readonly items: readonly string[]; readonly more: number }
export interface ReadableSummary { readonly highlights: readonly SummaryHighlight[]; readonly lines: readonly SummaryLine[] }

interface Entry { readonly key: string; readonly tag: string; readonly text: string; readonly items: string[] }

const ENTRY = /^\s*(?:[-*•]\s+)?@([\p{L}\d_.-]+)(?:\[([^\]]*)\])?\s*:?\s*(.*)$/u;
const HEADING = /^[#*\s]*(INDICE|DEFINIZIONI|RELAZIONI|OUTPUT|ANCORE PRESERVATE|STATO DI RIPRESA)(?:\s*\([^)]*\))?[*\s]*(?::\s*(.*))?$/;
const BULLET = /^\s*(?:[-*•]|\d{1,3}[.)])\s+/;
const TOPIC = /^\s*(?:[-*•]\s+)?\d{1,3}[.)]?\s+(.+)$/;
const DEEP = /^(?: {4}|\t)/;
const SAVED_REQUEST = "Richiesta utente in corso: ";
const SAVED_TASK = '{"ref":';
const SAVED_TASKS_INTRO = "Stato del piano al checkpoint";
const SAVED_TASKS_REST = "Altre attivita nel piano persistito";
const TASK_MARKS: Readonly<Record<string, string>> = { completed: "✓", failed: "✗", running: "●" };

function parsed(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

function savedLine(row: string): SummaryLine | undefined {
  if (row.startsWith(SAVED_TASKS_INTRO)) return undefined;
  if (row.startsWith(SAVED_TASKS_REST)) return { label: "", text: tr("le altre sono nella lista delle attività", "the others are in the task list"), nested: true };
  if (row.startsWith(SAVED_REQUEST)) {
    const request = row.slice(SAVED_REQUEST.length);
    return { label: tr("Richiesta in corso", "Current request"), text: oneLine(stringOrEmpty(parsed(request)) || request), nested: false };
  }
  const task = parsed(row);
  if (!isRecord(task) || !stringOrEmpty(task["title"])) return { label: "", text: row, nested: true };
  const details = [task["evidence"], task["notes"]].map(stringOrEmpty).filter(Boolean).map(text => " · " + text).join("");
  return { label: "", text: oneLine(`${TASK_MARKS[stringOrEmpty(task["status"])] ?? "○"} ${stringOrEmpty(task["title"])}${details}`), nested: true };
}

function headingLabel(section: string): string {
  switch (section) {
    case "RELAZIONI": return tr("Collegamenti", "Connections");
    case "OUTPUT": return tr("In breve", "In short");
    case "ANCORE PRESERVATE": return tr("Dettagli conservati parola per parola", "Details kept word for word");
    case "STATO DI RIPRESA": return tr("Attività salvate", "Saved tasks");
    default: return "";
  }
}

const isCurrentGoal = (entry: Entry): boolean => entry.key === "goal" && (!entry.tag || entry.tag.startsWith("current"));
const isDone = (entry: Entry): boolean => entry.key === "stato" && entry.tag.startsWith("done");
const isPending = (entry: Entry): boolean => entry.key === "stato" && entry.tag.startsWith("pending");
const isBlocker = (entry: Entry): boolean => entry.key === "blocker";
const isNext = (entry: Entry): boolean => entry.key === "next";

function entryLabel(entry: Entry): string {
  const rest = entry.tag.replace(/^(?:current|done|pending|action|user|\.\.)\s*,?\s*/, ""), tagged = (label: string): string => rest ? `${label} (${rest})` : label;
  if (isDone(entry)) return tagged(tr("Fatto", "Done"));
  if (isPending(entry)) return tagged(tr("Da fare", "To do"));
  switch (entry.key) {
    case "goal": return tagged(tr("Obiettivo", "Goal"));
    case "stato": return tagged(tr("Stato", "Status"));
    case "next": return tagged(tr("Prossimo passo", "Next step"));
    case "blocker": return tagged(tr("Problema aperto", "Open problem"));
    case "vincolo": return tagged(tr("Regola", "Rule"));
    case "scelta": return tagged(tr("Scelta", "Choice"));
    case "file": return tagged("File");
    case "ancora": return tagged(tr("Dettaglio", "Detail"));
    default: return tagged(entry.key.charAt(0).toUpperCase() + entry.key.slice(1));
  }
}

function highlight(entries: readonly Entry[], label: string, wanted: (entry: Entry) => boolean, limit: number, whole = false): SummaryHighlight {
  const items = entries.filter(wanted).flatMap(entry => !entry.text ? entry.items
    : whole && entry.text.endsWith(":") ? [entry.text, ...entry.items] : [entry.text.replace(/:$/, "")]);
  return { label, items: items.slice(0, limit), more: Math.max(0, items.length - limit) };
}

export function readableSummary(summary: string): ReadableSummary {
  const entries: Entry[] = [], topics: string[] = [], lines: SummaryLine[] = [];
  let section = "", entry: Entry | undefined;
  for (const row of plainText(summary).split("\n")) {
    if (!row.trim()) continue;
    const heading = HEADING.exec(row);
    if (heading) {
      section = heading[1]!; entry = undefined;
      const label = headingLabel(section), text = (heading[2] ?? "").trim();
      if (label || text) lines.push({ label, text, nested: false });
      continue;
    }
    const topic = section === "INDICE" ? TOPIC.exec(row)?.[1] : undefined;
    if (topic) { topics.push(topic.trim()); continue; }
    if (section === "STATO DI RIPRESA" || row.trimStart().startsWith(SAVED_TASK)) {
      const saved = savedLine(row.trim());
      if (saved) lines.push(saved);
      continue;
    }
    const found = ENTRY.exec(row);
    if (found) {
      entry = { key: found[1]!.toLowerCase(), tag: (found[2] ?? "").trim(), text: found[3]!.trim(), items: [] };
      entries.push(entry);
      const relation = entry.key === "r" && !entry.tag;
      lines.push({ label: relation ? "" : entryLabel(entry), text: entry.text, nested: relation });
      continue;
    }
    const text = row.replace(BULLET, "").trim();
    if (!DEEP.test(row)) entry?.items.push(text);
    lines.push({ label: "", text, nested: Boolean(entry) || BULLET.test(row) });
  }
  const highlights = [
    highlight(entries, tr("Obiettivo", "Goal"), isCurrentGoal, 3, true),
    highlight(entries, tr("Fatto", "Done"), isDone, 3),
    highlight(entries, tr("Da fare", "To do"), isPending, 3),
    highlight(entries, tr("Problemi aperti", "Open problems"), isBlocker, 2),
    highlight(entries, tr("Prossimo passo", "Next step"), isNext, 3, true),
  ].filter(part => part.items.length);
  return { highlights, lines: [...(topics.length ? [{ label: tr("Argomenti", "Topics"), text: topics.join(", "), nested: false }] : []), ...lines] };
}
