import { prepareSandboxProcess } from "../core/sandbox-network.js";
import { cloneRuntimeEnvironment, processEnvironment } from "../core/runtime-environment.js";
import { helperRuntimeEnv } from "../distribution/native-runtime.js";
import { sandboxFingerprint } from "../core/sandbox.js";

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { ToolOutputStore } from "../core/tool-result-store.js";
import { backgroundManager } from "../core/background.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tool, ToolCallPart, ToolContext, ToolResultPart } from "../core/types.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { executionPathKey, executionTargetKey, localExecutionTarget } from "../core/execution-target.js";
import { textFromMcpToolResult } from "../mcp/protocol.js";
import { DISCOVERY_TOOL_NAMES } from "./discovery.js";
import { normalizeToolInput } from "./normalize-input.js";
import { programSyntaxError } from "./program-input.js";

const DEFAULT_TIMEOUT_S = 120;
const MAX_TIMEOUT_S = 600;
const DEFAULT_BACKGROUND_TIMEOUT_S = 1800;
const MAX_BACKGROUND_TIMEOUT_S = 7200;
const MAX_LOG_CHARS = 20_000;
const MAX_VALUE_CHARS = 20_000;
const MAX_FULL_CHARS = 4_000_000;
const KERNEL_IDLE_MS = 10 * 60 * 1000;
const MAX_KERNELS = 8;

const NESTED_EVENT_OUTPUT_MAX = 16_000;

let nestedCallCounter = 0;

const BRIDGE_DENYLIST: ReadonlySet<string> = new Set([
  ...DISCOVERY_TOOL_NAMES,
  "run_program",
  "execute",
  "computer_control",
  "computer_batch",
]);


const KERNEL_SOURCE = `"use strict";
const util = require("node:util");
const { AsyncLocalStorage } = require("node:async_hooks");
const executionScope = new AsyncLocalStorage();
let buf = "";
let scanned = 0;
let seq = 0;
const pending = new Map();
const state = {};

function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }

function render(value) {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  try { return util.inspect(value, { depth: 5, maxArrayLength: 200, maxStringLength: 8000 }); }
  catch { return String(value); }
}

function callTool(name, args, structured = false) {
  const scope = executionScope.getStore();
  if (!scope?.active) return Promise.reject(new Error("programma gia' concluso"));
  return new Promise((resolve, reject) => {
    seq += 1;
    pending.set(seq, { resolve, reject, structured });
    send({ t: "call", id: scope.id, seq, name, structured, args: args === undefined ? {} : args });
  });
}

// Qualsiasi proprieta' e' una funzione-tool: tools.read_file({...}),
// tools["nome-con-trattini"]({...}). "then" escluso per non sembrare thenable.
const tools = new Proxy({}, {
  get(_t, prop) {
    if (typeof prop !== "string" || prop === "then" || prop === "toJSON") return undefined;
    if (prop === "$data") return executionScope.getStore()?.data ?? {};
    if (prop === "$result") return (name, args) => callTool(name, args, true);
    return (args) => callTool(prop, args);
  },
});

// Scorciatoie stile Code Mode. $ come template tag: i valori interpolati vengono
// quotati per la shell; await restituisce {stdout, stderr, exitCode} e lancia
// se il comando fallisce, salvo .nothrow(); .text(), .lines() e .json() danno
// direttamente lo stdout. edit(path, vecchio, nuovo) e' edit_file.
function shellQuote(value) {
  const text = String(value);
  return /^[A-Za-z0-9_\\/.:=@%+,-]+$/.test(text) ? text : "'" + text.replace(/'/g, "'\\\\''") + "'";
}

function shellCommand(command) {
  let throws = true;
  let run = null;
  const start = () => run || (run = callTool("bash", { command, structured: true }, true).then((r) => {
    const sc = (r && r.structuredContent) || {};
    const output = String((r && r.output) || "");
    const result = {
      stdout: typeof sc.stdout === "string" ? sc.stdout : output,
      stderr: typeof sc.stderr === "string" ? sc.stderr : "",
      exitCode: typeof sc.exitCode === "number" ? sc.exitCode : (r && r.isError ? 1 : 0),
    };
    if (throws && (result.exitCode !== 0 || (r && r.isError))) {
      const error = new Error("comando fallito (uscita " + result.exitCode + "): " + command + "\\n" + (result.stderr || output));
      Object.assign(error, result);
      throw error;
    }
    return result;
  }));
  const shell = {
    then(onDone, onFail) { return start().then(onDone, onFail); },
    catch(onFail) { return start().catch(onFail); },
    finally(onEnd) { return start().finally(onEnd); },
    nothrow() { throws = false; return shell; },
    text() { return start().then((r) => r.stdout); },
    lines() { return start().then((r) => r.stdout.split("\\n").filter((line) => line.length > 0)); },
    json() { return start().then((r) => JSON.parse(r.stdout)); },
  };
  return shell;
}

function $(strings, ...values) {
  if (typeof strings === "string") return shellCommand(strings);
  let command = strings[0];
  values.forEach((value, i) => {
    command += (Array.isArray(value) ? value.map(shellQuote).join(" ") : shellQuote(value)) + strings[i + 1];
  });
  return shellCommand(command);
}

function edit(path, oldString, newString) {
  return callTool("edit_file", { path, old_string: oldString, new_string: newString });
}

const fakeConsole = {};
for (const level of ["log", "info", "warn", "error", "debug", "trace"]) {
  fakeConsole[level] = (...parts) => {
    const scope = executionScope.getStore();
    if (scope?.active) send({
      t: "log", id: scope.id,
      line: parts.map((p) => (typeof p === "string" ? p : render(p))).join(" "),
    });
  };
}

async function execute(msg) {
  const scope = { id: msg.id, data: msg.data ?? {}, active: true };
  return executionScope.run(scope, async () => {
    const AsyncFunction = (async () => {}).constructor;
    try {
      // require/process oscurati: e' un invito a passare dai tool (che portano i
      // permessi), non un confine di sicurezza — il confine e' la conferma utente.
      // Globali e non parametri: un programma che dichiara const edit resta valido.
      globalThis.$ = $;
      globalThis.edit = edit;
      const fn = new AsyncFunction("tools", "state", "console", "require", "process", msg.code);
      const value = await fn(tools, state, fakeConsole, undefined, undefined);
      send({ t: "done", id: msg.id, value: render(value) });
    } catch (err) {
      send({ t: "done", id: msg.id, error: err instanceof Error ? (err.stack || err.message) : String(err) });
    } finally {
      scope.active = false;
    }
  });
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  // Una riga grande arriva in molti chunk: si cerca il newline solo nella parte nuova
  // e il buffer si taglia una volta per chunk, non una volta per riga.
  let idx, start = 0;
  while ((idx = buf.indexOf("\\n", Math.max(start, scanned))) >= 0) {
    const line = buf.slice(start, idx);
    start = idx + 1;
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.t === "exec") void execute(msg);
    else if (msg.t === "call_result") {
      const p = pending.get(msg.seq);
      if (!p) continue;
      pending.delete(msg.seq);
      if (p.structured) p.resolve(msg.result);
      else if (msg.isError) p.reject(new Error(String(msg.output ?? "errore tool")));
      else p.resolve(String(msg.output ?? ""));
    }
  }
  buf = buf.slice(start);
  scanned = buf.length;
});
// Il parent muore -> stdin si chiude -> il kernel esce: nessun orfano.
process.stdin.on("end", () => process.exit(0));
process.stdin.resume();
`;

function unrefStream(stream: unknown): void {
  (stream as { unref?: () => void } | null | undefined)?.unref?.();
}

function ensureKernelScript(): string {
  const hash = createHash("sha256").update(KERNEL_SOURCE).digest("hex").slice(0, 12);
  const dir = join(tmpdir(), "talos-program-kernel");
  const path = join(dir, `kernel-${hash}.cjs`);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, KERNEL_SOURCE, "utf8");
  }
  return path;
}


interface ExecOutcome {
  readonly logs: string;
  readonly logsTruncatedLines: number;
  readonly value: string;
  readonly error?: string;
  readonly kernelLost?: boolean;
  readonly restarted?: boolean;
  readonly fullLogs: string;
  readonly callCounts: ReadonlyMap<string, number>;
}

interface ExecWatch {
  readonly onStart?: (child: ChildProcess) => void;
  readonly onLog?: (line: string) => void;
}

interface ExecState {
  id: number;
  ctx: ToolContext;
  logs: string[];
  logChars: number;
  logsTruncatedLines: number;
  fullLogs: string[];
  fullChars: number;
  callCounts: Map<string, number>;
  onLog?: (line: string) => void;
  settle: (outcome: { value?: string; error?: string; kernelLost?: boolean }) => void;
  extendTo: (deadlineMs: number) => void;
}

class ProgramKernel {
  private child: ChildProcess | null = null;
  private stdoutBuf = "";
  private stdoutScanned = 0;
  private stderrTail = "";
  private nextExecId = 1;
  private generation = 0;
  private current: ExecState | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private replacesPrevious: boolean;
  private spawned = false;

  constructor(readonly key: string, replacesPrevious = false) { this.replacesPrevious = replacesPrevious; }

  takeRestarted(): boolean {
    const restarted = this.replacesPrevious;
    this.replacesPrevious = false;
    return restarted;
  }

  get alive(): boolean {
    return this.child !== null && this.child.exitCode === null && !this.child.killed;
  }

  exec(code: string, ctx: ToolContext, timeoutMs: number, data: Record<string, unknown>, watch: ExecWatch = {}): Promise<ExecOutcome> {
    const run = this.chain.then(() => this.execNow(code, ctx, timeoutMs, data, watch));
    this.chain = run.catch(() => undefined);
    return run;
  }

  kill(): void {
    this.generation++;
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) {
      try { child.kill(); } catch { }
    }
    if (this.current) {
      this.current.settle({ error: "kernel terminato", kernelLost: true });
      this.current = null;
    }
  }

  private async ensureChild(ctx: ToolContext): Promise<ChildProcess> {
    const generation = this.generation;
    const cwd = ctx.cwd;
    if (this.child && this.alive) return this.child;
    const script = ensureKernelScript();
    const env: NodeJS.ProcessEnv = helperRuntimeEnv(processEnvironment(ctx.env, {}, ctx.isolatedEnvironment));
    if (process.versions["electron"]) env["ELECTRON_RUN_AS_NODE"] = "1";
    const sandbox = await prepareSandboxProcess(process.execPath, [script], { ...ctx, env }, { readOnlyPaths: [script] });
    if (ctx.signal.aborted || generation !== this.generation) { sandbox.cleanup(); throw new Error("Kernel startup cancelled"); }
    const child = spawn(sandbox.command, sandbox.args, { cwd, windowsHide: true, env: sandbox.env, stdio: ["pipe", "pipe", "pipe", ...sandbox.extraFds] }) as import("node:child_process").ChildProcessWithoutNullStreams;
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => { if (this.child === child) this.onStdout(chunk); });
    child.stderr?.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });
    child.stdin?.on("error", () => { });
    const fail = (reason: string): void => {
      if (this.child !== child) return;
      this.child = null;
      if (this.current) {
        this.current.settle({ error: reason, kernelLost: true });
        this.current = null;
      }
    };
    child.on("exit", () => {
      sandbox.cleanup();
      const detail = this.stderrTail.trim();
      fail(`il kernel e' uscito in modo inatteso${detail ? `: ${detail}` : ""}`);
    });
    child.on("error", (err) => { sandbox.cleanup(); fail(`kernel non avviabile: ${err.message}`); });
    if (this.spawned) this.replacesPrevious = true;
    this.spawned = true;
    this.child = child;
    this.stdoutBuf = "";
    this.stdoutScanned = 0;
    this.stderrTail = "";
    return child;
  }

  private onStdout(chunk: string): void {
    this.stdoutBuf += chunk;
    let idx: number, start = 0;
    while ((idx = this.stdoutBuf.indexOf("\n", Math.max(start, this.stdoutScanned))) >= 0) {
      const line = this.stdoutBuf.slice(start, idx);
      start = idx + 1;
      if (!line.trim()) continue;
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      void this.onMessage(msg);
    }
    this.stdoutBuf = this.stdoutBuf.slice(start);
    this.stdoutScanned = this.stdoutBuf.length;
  }

  private async onMessage(msg: Record<string, unknown>): Promise<void> {
    const cur = this.current;
    if (!cur || Number(msg["id"]) !== cur.id) return;
    if (msg["t"] === "log") {
      this.appendLog(cur, String(msg["line"] ?? ""));
      return;
    }
    if (msg["t"] === "call") {
      const seq = Number(msg["seq"]);
      const name = String(msg["name"] ?? "");
      const args = msg["args"];
      const result = await this.dispatchTool(cur, name, args);
      if (this.current !== cur) return;
      const structured = msg["structured"];
      this.send(structured === true ? { t: "call_result", seq, isError: result.isError, result }
        : structured === false ? { t: "call_result", seq, output: result.output, isError: result.isError }
        : { t: "call_result", seq, output: result.output, isError: result.isError, result });
      return;
    }
    if (msg["t"] === "done" && Number(msg["id"]) === cur.id) {
      const error = msg["error"] === undefined ? undefined : String(msg["error"]);
      cur.settle(error !== undefined ? { error } : { value: String(msg["value"] ?? "") });
    }
  }

  private async dispatchTool(cur: ExecState, name: string, rawArgs: unknown): Promise<ToolResultPart> {
    const id = "prog-" + (++nestedCallCounter);
    const failure = (output: string): ToolResultPart => ({ type: "tool_result", callId: id, output, isError: true });
    if (cur.ctx.signal.aborted) return failure("programma interrotto");
    if (BRIDGE_DENYLIST.has(name)) return failure("il tool " + name + " non e' chiamabile da un programma");
    const tool = cur.ctx.tools?.get(name);
    if (tool?.requiresNativeCall) return failure("il tool " + name + " richiede una chiamata nativa");
    if (!tool) return failure("strumento sconosciuto: " + name);
    cur.callCounts.set(name, (cur.callCounts.get(name) ?? 0) + 1);
    const call: ToolCallPart = { type: "tool_call", id, name, input: normalizeToolInput(rawArgs, tool.inputSchema) };
    const result = await invokeToolCall(call, longCallContext(cur, name, call.input));
    return result.content ? { ...result, output: textFromMcpToolResult({ content: result.content }) } : result;
  }

  private appendLog(cur: ExecState, line: string): void {
    cur.onLog?.(line);
    if (cur.fullChars < MAX_FULL_CHARS) {
      const kept = line.slice(0, MAX_FULL_CHARS - cur.fullChars);
      cur.fullLogs.push(kept);
      cur.fullChars += kept.length + 1;
    }
    if (cur.logChars >= MAX_LOG_CHARS) {
      cur.logsTruncatedLines += 1;
      return;
    }
    const remaining = Math.max(0, MAX_LOG_CHARS - cur.logChars - 1);
    cur.logs.push(line.slice(0, remaining));
    cur.logChars += Math.min(line.length, remaining) + 1;
    if (line.length > remaining) cur.logsTruncatedLines += 1;
  }

  private send(msg: Record<string, unknown>): void {
    try { this.child?.stdin?.write(`${JSON.stringify(msg)}\n`); }
    catch { }
  }

  private touchIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => kernels.dispose(this.key), KERNEL_IDLE_MS);
    this.idleTimer.unref?.();
    this.child?.unref();
    unrefStream(this.child?.stdin);
    unrefStream(this.child?.stdout);
    unrefStream(this.child?.stderr);
  }

  private async execNow(code: string, ctx: ToolContext, timeoutMs: number, data: Record<string, unknown>, watch: ExecWatch): Promise<ExecOutcome> {
    let child: ChildProcess;
    try { ctx.signal.throwIfAborted(); child = await this.ensureChild(ctx); }
    catch (error) { return { logs: "", logsTruncatedLines: 0, fullLogs: "", value: "", error: `impossibile avviare il kernel: ${(error as Error).message}`, kernelLost: true, callCounts: new Map() }; }
    const restarted = this.takeRestarted();
    watch.onStart?.(child);
    return new Promise<ExecOutcome>((resolve) => {
      if (ctx.signal.aborted) {
        resolve({ logs: "", logsTruncatedLines: 0, fullLogs: "", value: "", error: "programma interrotto", callCounts: new Map() });
        return;
      }
      if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }

      const id = this.nextExecId;
      this.nextExecId += 1;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const started = Date.now();
      let deadline = started + timeoutMs;
      const execution = new AbortController();

      const cur: ExecState = {
        id, ctx: { ...ctx, signal: execution.signal },
        logs: [], logChars: 0, logsTruncatedLines: 0, fullLogs: [], fullChars: 0,
        callCounts: new Map(),
        ...(watch.onLog ? { onLog: watch.onLog } : {}),
        settle: (outcome) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          ctx.signal.removeEventListener("abort", onAbort);
          if (this.current === cur) this.current = null;
          execution.abort();
          if (!outcome.kernelLost) this.touchIdle();
          resolve({
            logs: cur.logs.join("\n"),
            logsTruncatedLines: cur.logsTruncatedLines,
            fullLogs: cur.logsTruncatedLines > 0 ? cur.fullLogs.join("\n") : "",
            value: outcome.value ?? "",
            ...(restarted ? { restarted: true } : {}),
            ...(outcome.error !== undefined ? { error: outcome.error } : {}),
            ...(outcome.kernelLost ? { kernelLost: true } : {}),
            callCounts: cur.callCounts,
          });
        },
        extendTo: (at) => {
          if (settled || at <= deadline) return;
          deadline = Math.min(at, started + MAX_NESTED_DEADLINE_MS);
          arm();
        },
      };

      const onAbort = (): void => {
        cur.settle({ error: "programma interrotto", kernelLost: true });
        this.kill();
      };

      const arm = (): void => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          cur.settle({
            error: `timeout dopo ${Math.round((Date.now() - started) / 1000)}s: il kernel e' stato terminato e lo stato e' perso. `
              + "Spezza il lavoro in programmi piu' brevi o alza timeout_s (o timeout_seconds del comando lungo).",
            kernelLost: true,
          });
          this.kill();
        }, Math.max(0, deadline - Date.now()));
      };
      arm();
      ctx.signal.addEventListener("abort", onAbort, { once: true });

      this.current = cur;
      try {
        child.stdin?.write(`${JSON.stringify({ t: "exec", id, code, data })}\n`);
      } catch (err) {
        cur.settle({ error: `kernel non raggiungibile: ${(err as Error).message}`, kernelLost: true });
        this.kill();
      }
    });
  }
}

class KernelStore {
  private readonly byKey = new Map<string, ProgramKernel>();
  private readonly seen = new Set<string>();

  acquire(key: string): ProgramKernel {
    const existing = this.byKey.get(key);
    if (existing) {
      this.byKey.delete(key);
      this.byKey.set(key, existing);
      return existing;
    }
    while (this.byKey.size >= MAX_KERNELS) {
      const oldest = this.byKey.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.dispose(oldest);
    }
    const kernel = new ProgramKernel(key, this.seen.has(key));
    this.seen.add(key);
    if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value as string);
    this.byKey.set(key, kernel);
    return kernel;
  }

  dispose(key: string): void {
    const kernel = this.byKey.get(key);
    if (!kernel) return;
    this.byKey.delete(key);
    kernel.kill();
  }

  disposeAll(): void {
    for (const key of [...this.byKey.keys()]) this.dispose(key);
    this.seen.clear();
  }

  forget(key: string): void {
    this.dispose(key);
    this.seen.delete(key);
  }
}

const kernels = new KernelStore();

const MAX_NESTED_DEADLINE_MS = 3_600_000;
const NESTED_GRACE_MS = 5_000;
const BASH_OUTPUT_DEFAULT_WAIT_S = 600;

function longCallContext(cur: ExecState, name: string, input: Record<string, unknown>): ToolContext {
  const seconds = (value: unknown): number => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_NESTED_DEADLINE_MS / 1000) : 0;
  };
  if (name === "bash" && input["background"] !== true) {
    const wait = seconds(input["timeout_seconds"]);
    if (wait) cur.extendTo(Date.now() + wait * 1000 + NESTED_GRACE_MS);
    return { ...cur.ctx, env: cloneRuntimeEnvironment(cur.ctx.env ?? process.env, { TALOS_BASH_AUTO_BACKGROUND_MS: "0" }) };
  }
  if (name === "bash_output" && input["wait"] !== false && input["kill"] !== true) {
    const wait = input["timeout_seconds"] === undefined ? BASH_OUTPUT_DEFAULT_WAIT_S : seconds(input["timeout_seconds"]);
    if (wait) cur.extendTo(Date.now() + wait * 1000 + NESTED_GRACE_MS);
  }
  return cur.ctx;
}

export function disposeProgramKernels(): void {
  kernels.disposeAll();
}

function kernelKey(ctx: ToolContext): string {
  const target = ctx.executionTarget ?? localExecutionTarget();
  const workspace = executionPathKey(target, realpathSync(ctx.cwd));
  return JSON.stringify([executionTargetKey(target), workspace, ctx.sessionId ?? null, sandboxFingerprint(ctx.env)]);
}

function clampTimeoutMs(raw: unknown, background = false): number {
  const fallback = background ? DEFAULT_BACKGROUND_TIMEOUT_S : DEFAULT_TIMEOUT_S;
  const s = typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
  return Math.min(Math.max(Math.floor(s), 1), background ? MAX_BACKGROUND_TIMEOUT_S : MAX_TIMEOUT_S) * 1000;
}

function startBackgroundProgram(code: string, ctx: ToolContext, key: string, timeoutMs: number, data: Record<string, unknown>): string {
  const firstLine = code.split("\n").find((line) => line.trim())?.trim() ?? "";
  const task = backgroundManager.createTask(`run_program: ${firstLine.slice(0, 160)}`, {
    cwd: ctx.cwd, description: "programma in background", ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
  });
  backgroundManager.markDetached(task.id, timeoutMs);
  const bgKey = `${key}#bg:${task.id}`;
  const kernel = kernels.acquire(bgKey);
  const { emitToolEvent: _detached, ...rest } = ctx;
  const bgCtx: ToolContext = { ...rest, signal: new AbortController().signal };
  void kernel.exec(code, bgCtx, timeoutMs + NESTED_GRACE_MS, data, {
    onStart: (child) => backgroundManager.setChild(task.id, child),
    onLog: (line) => backgroundManager.appendOutput(task.id, line + "\n"),
  }).then((outcome) => {
    const tail = composeOutput(code, { ...outcome, logs: "", logsTruncatedLines: 0, fullLogs: "" }, { ...bgCtx, sessionDir: undefined });
    backgroundManager.appendOutput(task.id, tail.output + "\n");
    backgroundManager.finishTask(task.id, tail.isError ? "failed" : "done", tail.isError ? 1 : 0);
  }, (error: unknown) => {
    backgroundManager.appendOutput(task.id, `errore programma: ${error instanceof Error ? error.message : String(error)}\n`);
    backgroundManager.finishTask(task.id, "failed", 1);
  }).finally(() => kernels.dispose(bgKey));
  return task.id;
}

function truncateValue(value: string, archived: string | null): string {
  if (value.length <= MAX_VALUE_CHARS) return value;
  return `${value.slice(0, MAX_VALUE_CHARS)}\n[valore troncato a ${MAX_VALUE_CHARS} caratteri: `
    + (archived ? `testo integrale in output_page id="${archived}"]` : "salva il resto in state e leggilo a pezzi con un programma successivo]");
}

function archiveFullOutput(outcome: ExecOutcome, ctx: ToolContext): string | null {
  const logsCut = outcome.logsTruncatedLines > 0;
  const valueCut = outcome.value.length > MAX_VALUE_CHARS;
  if ((!logsCut && !valueCut) || !ctx.sessionDir || !ctx.sessionId) return null;
  const parts = [logsCut ? outcome.fullLogs : outcome.logs, outcome.error !== undefined
    ? `errore programma: ${outcome.error}` : outcome.value ? `→ ${outcome.value.slice(0, MAX_FULL_CHARS)}` : ""];
  const text = parts.filter(Boolean).join("\n");
  if (!text) return null;
  const store = ToolOutputStore.open(ctx.sessionDir, ctx.roomStoreId ?? ctx.sessionId);
  return store.put(`run_program-${randomUUID()}`, "run_program", text)?.id ?? null;
}

function callSummary(counts: ReadonlyMap<string, number>): string {
  if (!counts.size) return "";
  const parts = [...counts.entries()].map(([name, n]) => (n > 1 ? `${name}×${n}` : name));
  return `(tool usati: ${parts.join(", ")})`;
}

function programSummary(code: string, outcome: ExecOutcome, archived: string | null): Record<string, unknown> {
  return {
    code,
    result: outcome.value,
    stdout: outcome.logs,
    stderr: "",
    toolsUsed: [...outcome.callCounts.entries()].map(([name, count]) => ({ name, count })),
    ...(outcome.error !== undefined ? { error: outcome.error } : {}),
    ...(outcome.kernelLost ? { kernelLost: true } : {}),
    ...(outcome.restarted ? { kernelRestarted: true } : {}),
    ...(archived ? { uncutOutput: archived } : {}),
  };
}

function composeOutput(code: string, outcome: ExecOutcome, ctx: ToolContext): { output: string; isError: boolean; structuredContent: Record<string, unknown> } {
  const sections: string[] = [];
  const archived = archiveFullOutput(outcome, ctx);
  if (outcome.restarted) {
    sections.push("[kernel nuovo: `state` e le variabili globali dei programmi precedenti sono persi, ricalcolali se servono]");
  }
  if (outcome.logs) sections.push(outcome.logs);
  if (outcome.logsTruncatedLines > 0) {
    sections.push(`[log troncati: ${outcome.logsTruncatedLines} righe omesse`
      + (archived ? `; testo integrale in output_page id="${archived}"]` : "]"));
  }
  if (outcome.error !== undefined) {
    sections.push(`errore programma: ${outcome.error}`);
    sections.push(outcome.kernelLost
      ? "(kernel terminato: `state` e le variabili globali sono persi)"
      : "(il kernel e' vivo: `state` e le variabili globali sono conservati, correggi e riesegui)");
    const summary = callSummary(outcome.callCounts);
    if (summary) sections.push(summary);
    return { output: sections.join("\n"), isError: true, structuredContent: programSummary(code, outcome, archived) };
  }
  sections.push(outcome.value ? `→ ${truncateValue(outcome.value, archived)}` : "→ (nessun valore di ritorno)");
  const summary = callSummary(outcome.callCounts);
  if (summary) sections.push(summary);
  return { output: sections.join("\n"), isError: false, structuredContent: programSummary(code, outcome, archived) };
}

export const runProgramTool: Tool = {
  name: "run_program",
  description:
    "Esegue un programma JavaScript in un kernel persistente della sessione, con i tool come funzioni async: "
    + "`const src = await tools.read_file({path:\"src/a.ts\"})`. Tutti i tool del catalogo sono chiamabili per "
    + "nome, anche quelli on-demand, senza tool_search. Usalo quando servono piu' azioni collegate "
    + "(leggi-filtra-scrivi, fan-out con Promise.all, cicli su molti file): un programma sostituisce molte tool "
    + "call e i risultati intermedi restano nel kernel, fuori dal contesto. `state` conserva valori tra "
    + "esecuzioni; le assegnazioni senza const/let persistono; `return` produce il risultato; console.log per il "
    + "progresso; un tool fallito lancia un'eccezione (try/catch). "
    + "Qui `bash` non passa in background dopo 10 s: attende la fine e restituisce l'output; con timeout_seconds "
    + "(e con l'attesa di bash_output) la scadenza del programma si allunga da sola, fino a un'ora. "
    + "Scorciatoie: `await $`rg -l ${pattern} src`.text()` lancia bash (valori interpolati gia' quotati; "
    + "await da' {stdout, stderr, exitCode} e lancia se il comando fallisce, salvo .nothrow(); anche .lines() e .json()); "
    + "`await edit(path, vecchio, nuovo)` modifica un file come edit_file. "
    + "`await tools.$result(nome, argomenti)` restituisce output, structuredContent, content e isError senza perdere i dati. "
    + "Passa script e testi multilinea nel parametro JSON data e leggili con tools.$data, senza annidarli nel codice. "
    + "Richiede conferma dell'utente, come bash. "
    + "Per una singola azione chiama il tool direttamente.",
  schema: {
    type: "object",
    properties: {
      code: {
        type: "string",
        description: "programma JavaScript (corpo di funzione async: await disponibile, return per il risultato)",
      },
      timeout_s: {
        type: "number",
        description: `tetto in secondi (default ${DEFAULT_TIMEOUT_S}, max ${MAX_TIMEOUT_S}; in background default ${DEFAULT_BACKGROUND_TIMEOUT_S}, max ${MAX_BACKGROUND_TIMEOUT_S})`,
      },
      background: {
        type: "boolean",
        description: "esegue staccato dal turno, in un kernel separato, fino a due ore: torna subito un id da leggere con bash_output",
      },
      data: { type: "object", description: "Dati JSON del programma, accessibili con tools.$data; script e testi passano senza escaping JavaScript" },
      reset: {
        type: "boolean",
        description: "riavvia il kernel della sessione prima di eseguire (state e globali persi)",
      },
    },
    required: ["code"],
  },
  handler: async (input, ctx) => {
    if (ctx.signal.aborted) return { output: "programma interrotto", isError: true };
    const code = String(input["code"] ?? "").trim();
    if (!code) {
      return { output: "indica `code`: il programma JavaScript da eseguire "
        + '(es. {"code":"const out = await tools.grep({pattern:\\"TODO\\"}); return out"})', isError: true };
    }
    const syntax = programSyntaxError(code);
    if (syntax) return syntax;
    const supplied = input["data"];
    if (supplied !== undefined && (!supplied || typeof supplied !== "object" || Array.isArray(supplied))) {
      return { output: "data deve essere un oggetto JSON", isError: true };
    }
    let data: Record<string, unknown>;
    try { data = JSON.parse(JSON.stringify(supplied ?? {})) as Record<string, unknown>; }
    catch { return { output: "data deve essere serializzabile in JSON", isError: true }; }
    const ok = await ctx.confirm("run_program", code + (supplied === undefined ? "" : "\n\n[data]\n" + JSON.stringify(data, null, 2)));
    if (ctx.signal.aborted) return { output: "programma interrotto", isError: true };
    if (!ok) return { output: "programma rifiutato dall'utente", isError: true };
    const key = kernelKey(ctx);
    if (input["background"] === true) {
      const timeoutMs = clampTimeoutMs(input["timeout_s"], true);
      const id = startBackgroundProgram(code, ctx, key, timeoutMs, data);
      return `programma avviato in background: id ${id} (tetto ${Math.round(timeoutMs / 60000)} min). `
        + `Log ed esito con bash_output id="${id}", che lo ferma anche con kill; a fine lavoro l'esito arriva da solo. `
        + "Gira in un kernel separato: `state` non e' condiviso con i programmi in primo piano.";
    }
    if (input["reset"] === true) kernels.forget(key);
    const kernel = kernels.acquire(key);
    const outcome = await kernel.exec(code, ctx, clampTimeoutMs(input["timeout_s"]), data);
    if (outcome.kernelLost) kernels.dispose(key);
    return composeOutput(code, outcome, ctx);
  },
};
