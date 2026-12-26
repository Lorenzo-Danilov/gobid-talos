import { createHash } from "node:crypto";
import { effectiveToolInput, effectiveToolName } from "./effort.js";
import type { ToolCallPart, ToolResultPart } from "./types.js";

export interface RepeatVerdict { readonly reminder?: string; readonly stop?: string }
interface Leaf { readonly name: string; readonly signature: string; readonly waiting: boolean }

const DEFAULT_LIMIT = 6, SMALLEST_LIMIT = 3;
const WRAPPERS: ReadonlySet<string> = new Set(["execute", "tool_invoke"]);
const PROGRAMS: ReadonlySet<string> = new Set(["execute", "run_program"]);
const SHELLS: ReadonlySet<string> = new Set(["bash", "powershell"]);
const WAITING: ReadonlySet<string> = new Set(["bash_output", "process_monitor", "monitor", "wait", "team_wait", "team_inbox", "team_report", "workflow",
  "mcp_tasks", "mcp_events", "ram_hear", "ram_status", "list_agents", "browser_click", "browser_type"]);
const SHELL_WAIT = /\b(?:sleep|wait|watch|start-sleep|wait-process|inotifywait)\b|\btail\s+-f\b/i;
const ARCHIVED_PAGE = /output_page id=\\*"(?:pg|tr)\d+/g;

export function repeatLimit(env: NodeJS.ProcessEnv): number {
  const raw = (env["TALOS_REPEAT_STOP"] ?? "").trim().toLowerCase();
  if (["0", "off", "false", "no"].includes(raw)) return Infinity;
  const own = Number(raw);
  return raw && Number.isInteger(own) && own >= SMALLEST_LIMIT ? own : DEFAULT_LIMIT;
}

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, ordered(item)]));
}

const digest = (value: unknown): string => createHash("sha256").update((JSON.stringify(ordered(value)) ?? "").replace(ARCHIVED_PAGE, "output_page")).digest("hex");
const resultDigest = (name: string, result: ToolResultPart): string => digest([result.output, result.isError === true, result.media, ...(PROGRAMS.has(name) ? [] : [result.content, result.structuredContent])]);

function isWaiting(name: string, input: Readonly<Record<string, unknown>>, failed: boolean): boolean {
  if (PROGRAMS.has(name)) return /\b(?:setTimeout|sleep)\b/.test(String(input["code"] ?? ""));
  if (SHELLS.has(name)) return SHELL_WAIT.test(String(input["command"] ?? ""));
  return !failed && (WAITING.has(name) || name.startsWith("computer_"));
}

export class RepeatGuard {
  private nested = new Map<string, readonly ToolCallPart[]>();
  private outcomes = new Map<string, { readonly digest: string; readonly failed: boolean }>();
  private last = "";
  private streak = 0;
  constructor(private readonly limit: number) {}

  called(call: ToolCallPart, parentId?: string): void {
    if (parentId) this.nested.set(parentId, [...this.nested.get(parentId) ?? [], call]);
  }

  finished(call: ToolCallPart, result: ToolResultPart): void {
    this.outcomes.set(call.id, { digest: resultDigest(call.name, result), failed: result.isError === true });
  }

  settle(calls: readonly ToolCallPart[], results: readonly ToolResultPart[], interrupted: boolean): RepeatVerdict {
    for (const call of calls) {
      const result = results.find(item => item.callId === call.id);
      if (result && !this.outcomes.has(call.id)) this.finished(call, result);
    }
    const leaves = calls.flatMap(call => this.leaves(call));
    this.nested = new Map(); this.outcomes = new Map();
    if (interrupted || !leaves.length || leaves.some(leaf => leaf.waiting)) { this.last = ""; this.streak = 0; return {}; }
    const round = [...new Set(leaves.map(leaf => leaf.signature))].sort().join("\n");
    this.streak = round === this.last ? this.streak + 1 : 1;
    this.last = round;
    return this.verdict([...new Set(leaves.map(leaf => leaf.name))].slice(0, 3).join(", "));
  }

  private verdict(names: string): RepeatVerdict {
    if (this.streak >= this.limit) return { stop: `Chiamata ripetuta senza progressi: ${names} per ${this.streak} volte` };
    const last = this.streak === this.limit - 1;
    if (!last && this.streak !== Math.ceil(this.limit / 2)) return {};
    return { reminder: `[TALOS_REPEAT]\nHai chiamato ${names} ${this.streak} volte di fila con gli stessi argomenti e lo stesso risultato. Ripetere non aggiunge nulla: `
      + "usa il risultato che hai, cambia argomenti o strumento, oppure spiega all'utente cosa ti blocca. Per attendere qualcosa usa monitor o bash_output."
      + (last ? " Alla prossima ripetizione identica il turno viene fermato." : "") };
  }

  private leaves(call: ToolCallPart): readonly Leaf[] {
    const name = effectiveToolName(call.name, call.input), input = effectiveToolInput(call.name, call.input) ?? {};
    const inner = (this.nested.get(call.id) ?? []).flatMap(child => this.leaves(child));
    const outcome = this.outcomes.get(call.id);
    if (inner.length && WRAPPERS.has(call.name)) return inner;
    const program = PROGRAMS.has(name) && inner.length > 0;
    const own = { name, signature: digest([name, program ? null : input, outcome?.digest]), waiting: isWaiting(name, input, outcome?.failed === true) };
    return program ? [...inner, own] : [own];
  }
}
