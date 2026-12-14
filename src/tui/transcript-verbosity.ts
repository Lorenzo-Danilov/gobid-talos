import { tr } from "./i18n.js";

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

type Kind = "command" | "read" | "edit" | "search" | "tool";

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
  return "tool";
}

function counted(kind: Kind, count: number): string {
  const one = count === 1;
  if (kind === "command") return one ? tr("1 comando", "1 command") : tr("{count} comandi", "{count} commands", { count });
  if (kind === "read") return one ? tr("1 lettura", "1 read") : tr("{count} letture", "{count} reads", { count });
  if (kind === "edit") return one ? tr("1 modifica", "1 edit") : tr("{count} modifiche", "{count} edits", { count });
  if (kind === "search") return one ? tr("1 ricerca", "1 search") : tr("{count} ricerche", "{count} searches", { count });
  return one ? tr("1 strumento", "1 tool") : tr("{count} strumenti", "{count} tools", { count });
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
  const order: readonly Kind[] = ["command", "read", "edit", "search", "tool"];
  const parts = order.filter(kind => counts.get(kind)).map(kind => counted(kind, counts.get(kind)!));
  const label = parts.join(", ") || tr("in corso", "running");
  return { label, active, failed };
}
