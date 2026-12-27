import { isComputerTool } from "./computer-presentation.js";
import { teamMessagesIn } from "./readable-tool-presentation.js";
import { terminalOf } from "./terminal-steps.js";
import type { TranscriptVerbosity } from "./transcript-verbosity.js";
import { isWorkflowCheck } from "./workflow-tool-presentation.js";

export interface GroupedOperation { readonly tool?: string; readonly input?: Readonly<Record<string, unknown>>; readonly output?: string; readonly state?: string }
export interface PlacedOperation<T extends GroupedOperation> { readonly entry: T; readonly start: number; readonly end: number }
export interface LiveRows { readonly times: ReadonlyMap<number, number>; readonly hidden: number; readonly terminals: ReadonlyMap<number, readonly number[]> }

const ALWAYS_JOINED: ReadonlySet<string> = new Set(["resolve", "bash", "run_program", "execute", "read_file", "list_dir", "grep", "glob",
  "recall", "tool_search", "skill_search", "web_fetch", "model_complete"]);
const ROUTINE: ReadonlySet<string> = new Set(["output_page", "web_search", "code_search", "code_map", "architecture_map", "file_activity", "memory_read", "memory_recall",
  "gobidgroup_status", "gobidgroup_note", "process_monitor", "process_run", "process_stop", "tool_list", "tool_describe", "skill_list", "vault_list", "list_agents",
  "mcp_list", "plugin_list", "wait", "terminal_open", "terminal_read", "terminal_write", "terminal_close",
  "browser_open", "browser_read", "browser_click", "browser_type", "browser_screenshot", "browser_close"]);
const ON_ITS_OWN = /^(?:edit_file|write_file|apply_patch|multi_edit|patch|ask_user|workflow|bash_output|agent|agent_stop|send_message|workspace_sessions|terminal_handover|suggest_prompt|project_instructions|mermaid_render|(?:team|gobidgroup|memory|skill|vault|image|video|speech|mcp|plugin|hooks|market|ram)_\w+)$/;
const LOOKING_TOOLS = /^(?:workspace_sessions|mcp_manage|plugin_manage)$/;
const LOOKING = /^(?:list|inspect|status)$/;
const WAITING = /^(?:wait_ms|timeout\w*|yield_time_ms)$/;

export function joinsOthers(operation: GroupedOperation, verbosity: TranscriptVerbosity): boolean {
  const tool = operation.tool ?? "";
  if (ALWAYS_JOINED.has(tool) || isComputerTool(tool) || isWorkflowCheck(tool, operation.input)) return true;
  if (verbosity !== "low") return false;
  return ROUTINE.has(tool) || LOOKING_TOOLS.test(tool) && LOOKING.test(String(operation.input?.["action"] ?? "list")) || tool === "team_inbox" && operation.state === "ok" && !teamMessagesIn({ name: tool, input: operation.input ?? {} }, operation.output ?? "").length;
}

function family(tool: string): string {
  const server = /^mcp__.+?__/.exec(tool)?.[0];
  return server ?? (ON_ITS_OWN.test(tool) ? "" : tool);
}

export function repeatedOperations<T extends GroupedOperation>(placed: readonly PlacedOperation<T>[], empty: (from: number, to: number) => boolean): ReadonlySet<T> {
  const repeated = new Set<T>();
  placed.forEach((current, index) => {
    const before = placed[index - 1], kind = family(current.entry.tool ?? "");
    if (!before || !kind || family(before.entry.tool ?? "") !== kind || !empty(before.end + 1, current.start)) return;
    repeated.add(before.entry).add(current.entry);
  });
  return repeated;
}

function operationKey(operation: GroupedOperation | undefined): string {
  return (operation?.tool ?? "") + JSON.stringify(operation?.input ?? {}, (name, value: unknown) => WAITING.test(name) ? undefined : value);
}

export function liveRows(run: readonly number[], operation: (row: number) => GroupedOperation | undefined, limit: number): LiveRows {
  const times = new Map<number, number>(), terminals = new Map<number, readonly number[]>();
  let hidden = run.length, last = "", shown = -1;
  for (let position = run.length - 1; position >= 0; position--) {
    const current = operation(run[position]!), terminal = terminalOf(current);
    const key = current?.state === "error" ? "" : terminal ? "terminal " + terminal : operationKey(current);
    if (key && key === last) {
      if (terminal) terminals.set(shown, [run[position]!, ...terminals.get(shown)!]);
      else times.set(shown, times.get(shown)! + 1);
    }
    else {
      if (times.size === limit) break;
      shown = run[position]!; last = key;
      times.set(shown, 1);
      if (terminal) terminals.set(shown, [shown]);
    }
    hidden = position;
  }
  const before = run.slice(0, hidden).map(row => terminalOf(operation(row)));
  return { times, terminals, hidden: before.filter((terminal, index) => !terminal || terminal !== before[index + 1]).length };
}
