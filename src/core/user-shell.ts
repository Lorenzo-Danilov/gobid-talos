import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { terminateChildProcess, type BackgroundManager } from "./background.js";
import { redactToolResult } from "./secrets.js";
import type { Session } from "./session.js";
import type { AgentEvent, ContentPart, ToolContext } from "./types.js";
import { paginate } from "../tools/pagination.js";
import { collapseProgress } from "../tools/progress-lines.js";
import { resolveShell } from "../tools/builtin.js";
import { shellEnvironment } from "../tools/shell-env.js";


export type ShellPrefix = "!" | ">";

export interface ShellInput {
  readonly prefix: ShellPrefix;
  readonly command: string;
  readonly silent?: true;
}

export const SILENT_SHELL_TIMEOUT_MS = 30 * 60_000;

export function parseShellInput(raw: string): ShellInput | null {
  const text = String(raw ?? "");
  const first = text.charAt(0);
  if (first !== "!" && first !== ">") return null;
  if (text.startsWith("!!")) return { prefix: "!", command: text.slice(2).trim(), silent: true };
  return { prefix: first, command: text.slice(1).trim() };
}

export function shellInputOf(input: string | readonly ContentPart[]): ShellInput | null {
  if (typeof input === "string") return parseShellInput(input);
  if (input.length !== 1) return null;
  const only = input[0]!;
  return only.type === "text" ? parseShellInput(only.text) : null;
}

export interface UserShellResult {
  readonly command: string;
  readonly cwd: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  readonly error?: string;
  readonly durationMs: number;
  readonly backgrounded?: string;
}

export interface UserShellOptions {
  readonly command: string;
  readonly cwd: string;
  readonly signal: AbortSignal;
  readonly timeoutMs?: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly onOutput?: (chunk: string, stream: "stdout" | "stderr") => void;
  readonly track?: { readonly manager: BackgroundManager; readonly sessionId?: string };
}

export function userShellTimeout(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env["TALOS_BASH_TIMEOUT"]);
  return Number.isFinite(n) && n > 0 ? n : 120_000;
}

function userShell(command: string, env: NodeJS.ProcessEnv): { shell: string; args: string[] } {
  const preferred = (env["SHELL"] ?? "").trim();
  if (process.platform !== "win32" && preferred && isAbsolute(preferred) && existsSync(preferred)) {
    return { shell: preferred, args: ["-c", command] };
  }
  return resolveShell(command);
}

const MAX_CAPTURE = 2_000_000;

function capped(text: string): string {
  if (text.length <= MAX_CAPTURE) return text;
  const half = MAX_CAPTURE / 2;
  return `${text.slice(0, half)}\n…[${text.length - MAX_CAPTURE} caratteri omessi]…\n${text.slice(-half)}`;
}

export function runUserShell(options: UserShellOptions): Promise<UserShellResult> {
  const started = Date.now();
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? userShellTimeout(env);
  const result = (fields: Partial<UserShellResult>, stdout: string, stderr: string): UserShellResult => ({
    command: options.command, cwd: options.cwd, stdout: capped(stdout), stderr: capped(stderr),
    exitCode: null, timedOut: false, aborted: false, durationMs: Date.now() - started, ...fields,
  });
  if (options.signal.aborted) return Promise.resolve(result({ aborted: true }, "", ""));

  return new Promise((resolvePromise) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let aborted = false;
    const { shell, args } = userShell(options.command, env);
    const group = process.platform !== "win32";
    const child = spawn(shell, args, { cwd: options.cwd, windowsHide: true, env: shellEnvironment(env),
      stdio: ["ignore", "pipe", "pipe"], detached: group });
    let grace: ReturnType<typeof setTimeout> | undefined;
    const finish = (fields: Partial<UserShellResult>): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (grace) clearTimeout(grace);
      options.signal.removeEventListener("abort", onAbort);
      resolvePromise(result(fields, stdout, stderr));
    };
    const kill = (): void => {
      if (group && child.pid) {
        try { process.kill(-child.pid, "SIGTERM"); return; } catch { }
      }
      terminateChildProcess(child);
    };
    const onAbort = (): void => { aborted = true; kill(); };
    const timer = setTimeout(() => {
      if (options.track) { options.track.manager.requestTaskBackground(task!.id); return; }
      timedOut = true; kill();
    }, timeoutMs);
    options.signal.addEventListener("abort", onAbort, { once: true });

    const track = options.track;
    const task = track ? track.manager.createTask(options.command, { cwd: options.cwd, sessionId: track.sessionId,
      description: "comando dell'utente (modalità shell)" }) : undefined;
    let detachedId: string | undefined;
    const toBackground = (): void => {
      if (settled || !task || !track) return;
      detachedId = task.id;
      track.manager.markDetached(task.id, 0);
      finish({ backgrounded: task.id });
    };
    if (task && track) {
      track.manager.setChild(task.id, child, group);
      track.manager.setForeground({ taskId: task.id, ...(track.sessionId ? { sessionId: track.sessionId } : {}), background: toBackground });
    }
    const ended = (code: number | null): void => {
      if (!task || !track) return;
      track.manager.clearForeground(task.id);
      if (task.status === "running") track.manager.finishTask(task.id, aborted ? "killed" : code === 0 ? "done" : "failed", code ?? undefined,
        aborted ? "user" : undefined);
    };

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (task) track!.manager.appendOutput(task.id, chunk);
      if (detachedId) return;
      if (stdout.length < MAX_CAPTURE * 2) stdout += chunk;
      options.onOutput?.(chunk, "stdout");
    });
    child.stderr?.on("data", (chunk: string) => {
      if (task) track!.manager.appendOutput(task.id, chunk);
      if (detachedId) return;
      if (stderr.length < MAX_CAPTURE * 2) stderr += chunk;
      options.onOutput?.(chunk, "stderr");
    });
    child.on("error", (err) => { ended(null); finish({ error: err.message }); });
    child.on("close", (code) => { ended(code); finish({ exitCode: code, timedOut, aborted }); });
    child.on("exit", (code) => {
      grace = setTimeout(() => { ended(code); finish({ exitCode: code, timedOut, aborted }); }, 500);
    });
  });
}

export function shellOutcome(result: UserShellResult): string | null {
  if (result.error) return `errore di avvio: ${result.error}`;
  if (result.timedOut) return `interrotto dopo ${Math.round(result.durationMs / 1000)}s (timeout)`;
  if (result.aborted) return "interrotto dall'utente";
  if (result.exitCode !== 0 && result.exitCode !== null) return `uscita ${result.exitCode}`;
  return null;
}

function xmlText(text: string): string {
  return text.replace(/<\/bash-(input|stdout|stderr)>/g, "</ bash-$1>");
}

export function formatShellMessage(
  result: UserShellResult,
  store?: { readonly sessionDir?: string; readonly sessionId?: string; readonly roomStoreId?: string; readonly cwd?: string; readonly env?: NodeJS.ProcessEnv },
): string {
  const ctx = store as ToolContext | undefined;
  const outcome = shellOutcome(result);
  const cover = (text: string) => store?.cwd
    ? redactToolResult({ cwd: store.cwd, env: store.env }, { type: "tool_result", callId: "user-shell", output: text, isError: false }).output : text;
  const stdout = paginate(collapseProgress(cover(result.stdout.replace(/\s+$/, ""))), "stdout shell", ctx);
  const stderr = paginate(cover([collapseProgress(result.stderr.replace(/\s+$/, "")), outcome ? `[${outcome}]` : ""].filter(Boolean).join("\n")),
    "stderr shell", ctx);
  return [
    "L'utente ha eseguito questo comando nel terminale della sessione (modalita' shell). "
      + "Leggi l'output e rispondi: dì in breve cosa mostra e prosegui se c'e' qualcosa da fare.",
    `<bash-input>${xmlText(result.command)}</bash-input>`,
    `<bash-stdout>${xmlText(stdout)}</bash-stdout><bash-stderr>${xmlText(stderr)}</bash-stderr>`,
  ].join("\n");
}

export function isShellMessage(text: string): boolean {
  return parseShellMessage(text) !== null;
}

export function parseShellMessage(text: string): { command: string; stdout: string; stderr: string } | null {
  const input = /<bash-input>([\s\S]*?)<\/bash-input>/.exec(text);
  if (!input) return null;
  const stdout = /<bash-stdout>([\s\S]*?)<\/bash-stdout>/.exec(text)?.[1] ?? "";
  const stderr = /<bash-stderr>([\s\S]*?)<\/bash-stderr>/.exec(text)?.[1] ?? "";
  return { command: input[1]!, stdout, stderr };
}

export async function executeUserShell(
  deps: {
    readonly session: Session;
    readonly config: { readonly cwd: string; readonly sessionDir?: string; readonly roomStoreId?: string };
    readonly env?: NodeJS.ProcessEnv;
  },
  command: string,
  sink: (event: AgentEvent) => void,
  signal: AbortSignal,
): Promise<{ readonly result: UserShellResult; readonly message: string } | null> {
  if (!command.trim()) return null;
  const call = { type: "tool_call" as const, id: `shell-${Date.now().toString(36)}`, name: "bash", input: { command, source: "user" } };
  sink({ type: "tool_call", call });
  const result = await runUserShell({ command, cwd: deps.config.cwd, signal, ...(deps.env ? { env: deps.env } : {}) });
  const outcome = shellOutcome(result);
  const output = [result.stdout.replace(/\s+$/, ""), result.stderr.replace(/\s+$/, ""), outcome ? `[${outcome}]` : ""]
    .filter(Boolean).join("\n") || "(nessun output)";
  sink({ type: "tool_result", result: { type: "tool_result", callId: call.id, output, isError: outcome !== null } });
  return { result, message: formatShellMessage(result, { ...deps.config, sessionId: deps.session.id, ...(deps.env ? { env: deps.env } : {}) }) };
}
