import { EventEmitter } from "node:events";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { PassThrough } from "node:stream";
import { EditorUnsupportedError, editorFeatureEnabled, type EditorExit, type EditorTerminal } from "../core/editor-host.js";
import { sandboxPolicy } from "../core/sandbox.js";
import { containsSecret } from "../core/secrets.js";
import type { ToolContext } from "../core/types.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { unattendedEnvironment } from "./unattended-env.js";

export interface EditorCommandPlan {
  readonly shell: string;
  readonly args: readonly string[];
  readonly spawned: { readonly command: string; readonly env: NodeJS.ProcessEnv };
  readonly localOnly: boolean;
  readonly extraEnv: Readonly<Record<string, string>>;
}

const FIRST_POLL_MS = 100;
const LAST_POLL_MS = 1_000;
const KILL_GRACE_MS = 5_000;
const OVERLAP_CHARS = 400;
const SECRET_NAME = /TOKEN|SECRET|PASS|CREDENTIAL|KEY|AUTH|COOKIE/i;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TERMINAL_CODES = /\x1b\][\s\S]*?(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_=>]/g;

function editorEnvironment(plan: EditorCommandPlan): { readonly env: Readonly<Record<string, string>>; readonly removed: readonly string[] } {
  const wanted = unattendedEnvironment({ ...plan.spawned.env, ...plan.extraEnv });
  const env = Object.fromEntries(Object.entries(wanted).filter((entry): entry is [string, string] => {
    const [name, value] = entry;
    if (value === undefined || process.env[name] === value && !Object.hasOwn(plan.extraEnv, name)) return false;
    return Object.hasOwn(plan.extraEnv, name) || !SECRET_NAME.test(name) && !containsSecret(value);
  }));
  return { env, removed: Object.keys(process.env).filter(name => wanted[name] === undefined && VARIABLE.test(name)) };
}

function mayUseEditor(ctx: ToolContext, plan: EditorCommandPlan): boolean {
  if (plan.localOnly || !ctx.editor?.hasTerminal() || !editorFeatureEnabled(ctx.env, "TALOS_ACP_EDITOR_TERMINAL")) return false;
  if (sandboxPolicy(ctx.env).enabled || plan.spawned.command !== plan.shell) return false;
  if (ctx.isolatedEnvironment || ctx.executionTarget && ctx.executionTarget.kind !== "local") return false;
  return plan.args.length === 2 && plan.args[0] === "-c";
}

export async function startInEditor(ctx: ToolContext, plan: EditorCommandPlan): Promise<ChildProcessWithoutNullStreams | undefined> {
  if (!mayUseEditor(ctx, plan)) return undefined;
  const { env, removed } = editorEnvironment(plan);
  const prelude = `exec </dev/null\n${removed.length ? `unset ${removed.join(" ")}\n` : ""}`;
  const callId = hookToolContext.getStore()?.currentToolCall?.().id;
  try {
    const terminal = await ctx.editor!.startCommand({
      command: plan.shell, args: ["-c", prelude + plan.args[1]!], env, cwd: ctx.cwd, ...(callId ? { callId } : {}),
    }, ctx.signal);
    return new EditorProcess(terminal) as unknown as ChildProcessWithoutNullStreams;
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (error instanceof EditorUnsupportedError) return undefined;
    throw new Error(`l'editor non ha avviato il comando (${(error as Error).message}). Non l'ho avviato altrove. Per usare sempre il terminale di Talos imposta TALOS_ACP_EDITOR_TERMINAL=0`);
  }
}

export function newTerminalText(shown: string, current: string): string {
  if (current.startsWith(shown)) return current.slice(shown.length);
  const anchor = shown.slice(-OVERLAP_CHARS), at = current.lastIndexOf(anchor);
  return at >= 0 ? current.slice(at + anchor.length) : `\n[output precedente non piu' disponibile nell'editor]\n${current}`;
}

export class EditorProcess extends EventEmitter {
  readonly stdin = null;
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly pid = undefined;
  exitCode: number | null = null;
  signalCode: string | null = null;
  private shown = "";
  private ended = false;
  private killed = false;
  private forceExit: (exit: EditorExit) => void = () => {};

  constructor(private readonly terminal: EditorTerminal) {
    super();
    void this.follow();
  }

  kill(): boolean {
    if (this.ended) return false;
    if (this.killed) return true;
    this.killed = true;
    this.terminal.kill().catch(() => {});
    setTimeout(() => this.forceExit({ exitCode: null, signal: "SIGTERM" }), KILL_GRACE_MS).unref();
    return true;
  }

  private async follow(): Promise<void> {
    let exit: EditorExit | undefined, failure: Error | undefined;
    const finished = Promise.race([this.terminal.exited, new Promise<EditorExit>(resolve => { this.forceExit = resolve; })])
      .then(value => { exit = value; }, error => { failure = error as Error; });
    let pause = FIRST_POLL_MS;
    while (!exit && !failure) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([finished, new Promise<void>(resolve => { timer = setTimeout(resolve, pause); })]);
      clearTimeout(timer);
      if (exit || failure) break;
      const asked = Date.now();
      await Promise.race([finished, this.pull(false).catch(() => {})]);
      pause = Math.min(LAST_POLL_MS, Math.max(pause * 1.5, (Date.now() - asked) * 4));
    }
    if (failure) await this.terminal.kill().catch(() => {});
    else await this.pull(true).catch(() => { this.stdout.write("\n[l'editor non ha restituito tutto l'output]\n"); });
    this.ended = true;
    await this.terminal.release().catch(() => {});
    if (failure) { this.emit("error", failure); return; }
    this.exitCode = exit!.exitCode;
    this.signalCode = exit!.signal ?? (this.killed && exit!.exitCode === null ? "SIGTERM" : null);
    await Promise.all([this.stdout, this.stderr].map(stream => new Promise<void>(resolve => {
      stream.once("end", resolve);
      stream.end();
      stream.resume();
    })));
    this.emit("exit", this.exitCode, this.signalCode);
    this.emit("close", this.exitCode, this.signalCode);
  }

  private async pull(final: boolean): Promise<void> {
    const { text } = await this.terminal.output();
    if (this.ended) return;
    const clean = text.replace(TERMINAL_CODES, "").replace(/\r\n/g, "\n");
    const stable = final ? clean : clean.slice(0, clean.lastIndexOf("\n") + 1);
    if (!final && stable.length < this.shown.length && this.shown.startsWith(stable)) return;
    const added = newTerminalText(this.shown, stable);
    if (!added) return;
    this.shown = stable;
    this.stdout.write(added);
  }
}
