import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { isWorkflowCheck, workflowToolArg } from "./workflow-tool-presentation.js";
import { commandPurposes } from "./command-purpose.js";
import { programCode, programSteps } from "./program-presentation.js";
import { toolArg, toolLabel } from "./tool-presentation.js";
import { computerAction, isComputerTool } from "./computer-presentation.js";
import { fitLine, oneLine, plainText, terminalWidth } from "./terminal-text.js";
import { lastPathPart } from "../core/text.js";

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
  readonly reason?: string;
  readonly title?: string;
}

const TEAM_CHECKS: ReadonlySet<string> = new Set(["team_report", "team_inbox", "team_wait", "list_agents"]);

type Kind = "team" | "computer" | "command" | "read" | "edit" | "search" | "tool";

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
  if (TEAM_CHECKS.has(name)) return "team";
  return isComputerTool(name) ? "computer" : "tool";
}

function counted(kind: Kind, count: number): string {
  const one = count === 1;
  if (kind === "command") return one ? tr("1 comando", "1 command") : tr("{count} comandi", "{count} commands", { count });
  if (kind === "team") return one ? tr("1 controllo del team", "1 team check") : tr("{count} controlli del team", "{count} team checks", { count });
  if (kind === "computer") return one ? tr("1 azione sul computer", "1 computer action") : tr("{count} azioni sul computer", "{count} computer actions", { count });
  if (kind === "read") return one ? tr("1 lettura", "1 read") : tr("{count} letture", "{count} reads", { count });
  if (kind === "edit") return one ? tr("1 modifica", "1 edit") : tr("{count} modifiche", "{count} edits", { count });
  if (kind === "search") return one ? tr("1 ricerca", "1 search") : tr("{count} ricerche", "{count} searches", { count });
  return one ? tr("1 operazione", "1 operation") : tr("{count} operazioni", "{count} operations", { count });
}

const MAX_SUBJECTS = 3;

interface Subject { readonly text: string; readonly generic: boolean }

function activitySubjects(item: ActivityItem): readonly Subject[] {
  if (item.title) return [{ text: item.title, generic: false }];
  const code = programCode({ name: item.tool, input: item.input });
  if (code !== undefined) return programSteps(code);
  const text = activitySubject(item);
  return text ? [{ text, generic: false }] : [];
}

function activitySubject(item: ActivityItem): string {
  const args = item.tool === "execute" && item.input["args"] && typeof item.input["args"] === "object" ? item.input["args"] as Record<string, unknown> : item.input;
  const kind = activityKind(item), command = args["command"], path = args["path"], purpose = args["description"];
  if (kind === "command" && typeof purpose === "string" && purpose.trim()) return oneLine(plainText(purpose)).trim();
  if (kind === "team") return "";
  if (kind === "computer") return plainText(fitLine(computerAction({ name: innerTool(item), input: args }), 40));
  if (kind === "command" && typeof command === "string") return plainText(fitLine(commandPurposes(command)[0] ?? "", 48));
  if (isWorkflowCheck(innerTool(item), args)) return "Workflow: " + workflowToolArg(args);
  if (kind === "read" || kind === "edit") {
    const name = typeof path === "string" ? oneLine(plainText(lastPathPart(path))).slice(0, 32) : "";
    return name ? (kind === "read" ? tr("Legge {name}", "Reads {name}", { name }) : tr("Modifica {name}", "Edits {name}", { name })) : "";
  }
  const call: ToolCallPart = { type: "tool_call", id: "", name: innerTool(item), input: args };
  return oneLine(plainText(fitLine(`${toolLabel(call.name)} ${toolArg(call)}`, 48))).trim();
}

export function commandTitle(item: ActivityItem, columns = Infinity, onlyKnown = false): string {
  if (activityKind(item) !== "command" && programCode({ name: item.tool, input: item.input }) === undefined) return "";
  const names = [...new Set(activitySubjects(item).filter(subject => !onlyKnown || !subject.generic).map(subject => subject.text))]
    .map((name, index) => index ? name.replace(/^\p{Lu}(?=\p{Ll}+(?:\s|$))/u, letter => letter.toLowerCase()) : name);
  const told = (count: number): string => names.slice(0, count).join(", ") + (names.length > count ? ` +${names.length - count}` : "");
  let shown = Math.min(MAX_SUBJECTS, names.length);
  while (shown > 1 && terminalWidth(told(shown)) > columns) shown--;
  return names.length ? told(shown) + "  " : "";
}

export function activityHeadline(items: readonly ActivityItem[], columns = Infinity): string {
  const summary = activitySummary(items), alone = items.length === 1;
  const told = items.map(item => alone || item.state !== "running" ? activitySubjects(item) : []);
  const all = told.flat(), ordered = [...all.filter(subject => !subject.generic), ...all.filter(subject => subject.generic)];
  const subjects = [...new Set(ordered.map(subject => subject.text))];
  const reason = alone && items[0]!.state === "error" ? oneLine(plainText(items[0]!.reason ?? "")) || tr("non riuscito", "failed") : "";
  const outcome = (reason ? " · " + reason : summary.failed ? " · " + tr("{count} con errore", "{count} failed", { count: summary.failed }) : "")
    + (summary.active ? " · " + tr("in corso", "running") + "…" : "");
  if (!subjects.length) return summary.label + (summary.active && summary.label === tr("in corso", "running") ? "…" : outcome);
  const compose = (names: readonly string[], shownNames = names): string => {
    const hidden = items.filter((item, index) => item.state !== "running" && !told[index]!.some(subject => shownNames.includes(subject.text))).length;
    const more = !hidden ? "" : " · " + (hidden === 1 ? tr("un'altra", "1 more") : tr("altre {count}", "{count} more", { count: hidden }));
    return names.join(" · ") + more + outcome;
  };
  for (let shown = Math.min(MAX_SUBJECTS, subjects.length); shown > 0; shown--) {
    const text = compose(subjects.slice(0, shown));
    if (terminalWidth(text) <= columns) return text;
  }
  const first = subjects.slice(0, 1), room = columns - terminalWidth(compose([""], first));
  return room > 0 ? compose([plainText(fitLine(subjects[0]!, room))], first) : plainText(fitLine(summary.label + outcome, columns));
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
  const order: readonly Kind[] = ["team", "computer", "command", "read", "edit", "search", "tool"];
  const parts = order.filter(kind => counts.get(kind)).map(kind => counted(kind, counts.get(kind)!));
  const label = parts.join(", ") || tr("in corso", "running");
  return { label, active, failed };
}
