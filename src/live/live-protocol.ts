import type { SessionSidebarData } from "../tui/session-sidebar.js";
import type { LimitKind, LimitStatus } from "../core/run-limits.js";
import type { LiveFrame } from "./live-frame.js";
import type { LiveScheduleRequest, LiveSchedules } from "./live-schedules.js";

export type LiveTabKind = "main" | "chat" | "agent";

export interface LiveTab {
  readonly id: string;
  readonly title: string;
  readonly kind: LiveTabKind;
  readonly running: boolean;
  readonly activity: string;
  readonly viewed: boolean;
}

export interface LiveImage {
  readonly name: string;
  /** A file on this machine. */
  readonly path: string;
}

export interface LiveMessage {
  readonly role: "user" | "assistant" | "tool";
  readonly text: string;
  /** Images the user pasted with the message. */
  readonly images?: readonly LiveImage[];
}

export interface LiveState {
  readonly cwd: string;
  readonly title: string;
  readonly model: string;
  readonly permissions: string;
  readonly viewed: string;
  readonly waitingForUser: boolean;
  readonly panelOpen?: boolean;
  readonly tabs: readonly LiveTab[];
}

export interface LiveSavedSession {
  readonly id: string;
  readonly title: string;
}

export interface LiveCommand {
  readonly name: string;
  readonly description: string;
}

export interface LiveWorkflow {
  readonly name: string;
  readonly description: string;
  readonly kind: "commands" | "script";
  readonly steps: number;
  readonly inputs: readonly string[];
  readonly last?: string;
}

export interface LiveWorkflowRun {
  readonly id: string;
  readonly workflow: string;
  readonly state: string;
  readonly origin: string;
  readonly started_at: string;
  readonly ended_at?: string;
  /** The run as the terminal shows it: header, one line per step, the outcome. */
  readonly text: string;
  /** Its steps, the running one with what it printed so far. */
  readonly steps: readonly LiveWorkflowStep[];
}

export interface LiveWorkflowStep {
  readonly name: string;
  readonly command: string;
  readonly state: string;
  readonly output: string;
  readonly duration_ms?: number;
  readonly exit_code?: number | null;
  readonly reason?: string;
}

/** The tab's to-do list (its plan), so a client shows it next to the workflow. */
export interface LivePlanGroup {
  readonly title: string;
  readonly tasks: readonly { readonly id: string; readonly title: string; readonly status: string }[];
}

export interface LiveSide {
  readonly tab: string;
  readonly title: string;
  readonly location: string;
  readonly project: string;
  readonly permissions?: string;
  readonly model: string;
  readonly effort?: string;
  readonly running: boolean;
  readonly activity: string;
  readonly waiting: boolean;
  readonly panel_open: boolean;
  readonly cost: number;
  readonly context?: SessionSidebarData["context"];
  readonly mcp: SessionSidebarData["mcp"];
  readonly groups: readonly LivePlanGroup[];
  readonly limits: readonly LimitStatus[];
}

export interface LiveMemory {
  readonly name: string;
  readonly description: string;
  readonly type: string;
  readonly body?: string;
}

export interface LiveModels {
  readonly model: string;
  readonly effort: string;
  readonly efforts: readonly string[];
  readonly models: readonly string[];
}

export type LiveResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export interface LiveHost {
  state(): LiveState;
  read(tab: string, limit: number): readonly LiveMessage[] | undefined;
  submit(tab: string, text: string, origin: string): LiveResult;
  view(tab: string): boolean;
  newChat(): Promise<string>;
  resume(sessionId: string): Promise<string>;
  close(tab: string): boolean;
  stop(tab: string): boolean;
  saved(): readonly LiveSavedSession[];
  commands(): readonly LiveCommand[];
  /** The project's workflows and the tab's recent runs with their steps. */
  workflows?(tab: string): { readonly workflows: readonly LiveWorkflow[]; readonly runs: readonly LiveWorkflowRun[]; readonly plan?: readonly LivePlanGroup[] };
  /** `/workflow:<nome> input=valore…` started in the tab like the terminal's panel, without a model turn. */
  runWorkflow?(tab: string, line: string): Promise<{ readonly run?: string; readonly workflow: string; readonly sent?: boolean }>;
  schedules?(tab: string): LiveSchedules | undefined;
  requestSchedule?(tab: string, params: Readonly<Record<string, unknown>>): LiveScheduleRequest;
  side?(tab: string): LiveSide | undefined;
  limit?(tab: string, kind: LimitKind, value: number | null): Promise<readonly LimitStatus[]>;
  memories(name?: string, query?: string): { readonly index: string; readonly memories: readonly LiveMemory[] };
  models(refresh: boolean): Promise<LiveModels>;
  vault(): readonly string[];
  screen(): readonly string[];
  frame(): LiveFrame;
  keys(sequence: string): LiveResult;
  subscribe(listener: () => void): () => void;
}

export interface LiveRequest {
  readonly id: number | string;
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface LiveResponse {
  readonly id: number | string;
  readonly result?: unknown;
  readonly error?: string;
}

export interface LiveTurnEnd {
  readonly event: "turn_end";
  readonly tab: string;
  readonly title: string;
  readonly reply: string;
  readonly at: number;
}

export const LIVE_KEYS: Readonly<Record<string, string>> = {
  enter: "\r", escape: "\x1b", tab: "\t", backspace: "\x7f", space: " ",
  up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D",
  pageup: "\x1b[5~", pagedown: "\x1b[6~", home: "\x1b[H", end: "\x1b[F", delete: "\x1b[3~",
  "shift+tab": "\x1b[Z", "alt+enter": "\x1b\r",
};

export function liveKeySequence(keys: readonly unknown[]): string | undefined {
  let sequence = "";
  for (const key of keys) {
    if (typeof key !== "string" || !key) return undefined;
    const named = LIVE_KEYS[key.toLowerCase()];
    if (named) { sequence += named; continue; }
    const pointer = /^(click|wheelup|wheeldown)@(\d{1,4}),(\d{1,4})$/.exec(key);
    if (pointer) {
      const at = `${Math.max(1, Number(pointer[2]))};${Math.max(1, Number(pointer[3]))}`;
      sequence += pointer[1] === "click" ? `\x1b[<0;${at}M\x1b[<0;${at}m` : `\x1b[<${pointer[1] === "wheelup" ? 64 : 65};${at}M`;
      continue;
    }
    if ([...key].length !== 1 || /[\u0000-\u001f\u007f]/.test(key)) return undefined;
    sequence += key;
  }
  return sequence || undefined;
}

const BLOCKED_COMMANDS = new Set(["permissions", "sandbox"]);

export function liveInputRefusal(text: string): string | undefined {
  const line = text.trim();
  if (!line) return "empty";
  if (/^[!>]/.test(line)) return "shell";
  const command = /^\/([^\s]+)/.exec(line)?.[1]?.toLowerCase();
  return command && BLOCKED_COMMANDS.has(command) ? "permissions" : undefined;
}
