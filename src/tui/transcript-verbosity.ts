import { tr } from "./i18n.js";
import { isWorkflowCheck, workflowToolArg } from "./workflow-tool-presentation.js";
import { commandPurposes } from "./command-purpose.js";
import { computerAction, isComputerTool } from "./computer-presentation.js";
import { fitLine, oneLine, plainText, terminalWidth } from "./terminal-text.js";

export type TranscriptVerbosity = "low" | "medium" | "high";
export const VERBOSITY_LEVELS: readonly TranscriptVerbosity[] = ["low", "medium", "high"];
export const DEFAULT_VERBOSITY: TranscriptVerbosity = "low";

export function parseVerbosity(value: unknown): TranscriptVerbosity | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim().toLowerCase();
  if (raw === "low" || raw === "bassa" || raw === "basso") return "low";
  if (raw === "medium" || raw === "media" || raw === "medio") return "medium";
  if (raw === "high" || raw === "alta" || raw === "alto") return "high";
  return undefined;
}

export function nextVerbosity(current: TranscriptVerbosity): TranscriptVerbosity {
  return VERBOSITY_LEVELS[(VERBOSITY_LEVELS.indexOf(current) + 1) % VERBOSITY_LEVELS.length]!;
}

export function verbosityLabel(level: TranscriptVerbosity): string {
  if (level === "low") return tr("bassa: un riepilogo per ogni serie di strumenti", "low: one summary per run of tools");
  if (level === "medium") return tr("media: una riga per strumento", "medium: one row per tool");
  return tr("alta: ogni strumento con la sua anteprima", "high: every tool with its preview");
}

export interface ActivityItem {
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly state: string;
}

type Kind = "computer" | "command" | "read" | "edit" | "search" | "tool";

function innerTool(item: ActivityItem): string {
  if (item.tool === "execute" && item.input["mode"] === "call" && typeof item.input["tool"] === "string") return item.input["tool"];
  return item.tool;
}

export function activityKind(item: ActivityItem): Kind {
  const name = innerTool(item).toLowerCase();
  if (name === "bash" || name === "shell" || name === "run_program") return "command";
  if (name === "read_file" || name === "read" || name === "list_dir") return "read";
  if (name === "edit_file" || name === "write_file" || name === "apply_patch" || name === "patch" || name === "multi_edit") return "edit";
  if (name === "grep" || name === "glob" || name === "find_files" || name === "web_search" || name === "web_fetch" || name === "search") return "search";
  return isComputerTool(name) ? "computer" : "tool";
}

function counted(kind: Kind, count: number): string {
  const one = count === 1;
  if (kind === "command") return one ? tr("1 comando", "1 command") : tr("{count} comandi", "{count} commands", { count });
  if (kind === "computer") return one ? tr("1 azione sul computer", "1 computer action") : tr("{count} azioni sul computer", "{count} computer actions", { count });
  if (kind === "read") return one ? tr("1 lettura", "1 read") : tr("{count} letture", "{count} reads", { count });
  if (kind === "edit") return one ? tr("1 modifica", "1 edit") : tr("{count} modifiche", "{count} edits", { count });
  if (kind === "search") return one ? tr("1 ricerca", "1 search") : tr("{count} ricerche", "{count} searches", { count });
  return one ? tr("1 strumento", "1 tool") : tr("{count} strumenti", "{count} tools", { count });
}

const MAX_SUBJECTS = 3;
const baseName = (path: string): string => path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? "";

function activitySubject(item: ActivityItem): string {
  const args = item.tool === "execute" && item.input["args"] && typeof item.input["args"] === "object" ? item.input["args"] as Record<string, unknown> : item.input;
  const kind = activityKind(item), command = args["command"], path = args["path"], purpose = args["description"];
  if (kind === "command" && typeof purpose === "string" && purpose.trim()) return oneLine(plainText(purpose)).trim();
  if (kind === "computer") return plainText(fitLine(computerAction({ name: innerTool(item), input: args }), 40));
  if (kind === "command" && typeof command === "string") return plainText(fitLine(commandPurposes(command)[0] ?? "", 48));
  if (isWorkflowCheck(innerTool(item), args)) return "Workflow: " + workflowToolArg(args);
  const name = (kind === "read" || kind === "edit") && typeof path === "string" ? baseName(path) : "";
  return oneLine(plainText(name)).slice(0, 32);
}

export function activityHeadline(items: readonly ActivityItem[], columns = Infinity): string {
  const summary = activitySummary(items);
  const subjects = [...new Set(items.filter(item => item.state !== "running").map(activitySubject).filter(Boolean))];
  const outcome = (summary.failed ? " · " + tr("{count} con errore", "{count} failed", { count: summary.failed }) : "")
    + (summary.active ? " · " + tr("in corso", "running") + "…" : "");
  if (!subjects.length) return summary.label + outcome;
  const compose = (names: readonly string[]): string => summary.label + " · " + names.join(", ")
    + (subjects.length > names.length ? " +" + (subjects.length - names.length) : "") + outcome;
  for (let shown = Math.min(MAX_SUBJECTS, subjects.length); shown > 0; shown--) {
    const text = compose(subjects.slice(0, shown));
    if (terminalWidth(text) <= columns) return text;
  }
  const room = columns - terminalWidth(compose([""]));
  return room > 0 ? compose([plainText(fitLine(subjects[0]!, room))]) : summary.label + outcome;
}

export function activitySummary(items: readonly ActivityItem[]): { readonly label: string; readonly active: boolean; readonly failed: number } {
  const counts = new Map<Kind, number>();
  let active = false, failed = 0;
  for (const item of items) {
    if (item.state === "running") { active = true; continue; }
    if (item.state === "error") failed++;
    const kind = activityKind(item);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const order: readonly Kind[] = ["computer", "command", "read", "edit", "search", "tool"];
  const parts = order.filter(kind => counts.get(kind)).map(kind => counted(kind, counts.get(kind)!));
  const label = parts.join(", ") || tr("in corso", "running");
  return { label, active, failed };
}
