import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { backgroundCompletionContext } from "./background-events.js";
import { stopForegroundProcesses, type SurvivingProcess } from "./foreground-processes.js";
import { omittedMiddle } from "../tools/head-tail.js";
import { awakeTimeout, sleepWatch, type AwakeTimer } from "./sleep-watch.js";

export const PROCESS_TAG_ENV = "TALOS_PROCESS_TAG";

export interface ProcessTree {
  readonly tag: string;
  readonly msysShell?: string;
}

export function newProcessTree(shell: string): ProcessTree {
  const msys = process.platform === "win32" && /(^|[\\/])(?:ba)?sh(\.exe)?$/i.test(shell);
  return { tag: randomUUID(), ...(msys ? { msysShell: shell } : {}) };
}

const MSYS_TAGGED_WINPIDS =
  `for f in $(grep -laF -- "${PROCESS_TAG_ENV}=$1" /proc/[0-9]*/environ 2>/dev/null); do ` +
  `read -r w < "\${f%environ}winpid" && echo "$w"; done; true`;

function run(file: string, args: readonly string[]): Promise<string> {
  return new Promise(resolve => {
    execFile(file, args, { windowsHide: true, timeout: 15_000 }, (_error, stdout) => resolve(String(stdout ?? "")));
  });
}

export async function taggedProcessIds(tree: ProcessTree): Promise<number[]> {
  if (!tree.msysShell) return [];
  const out = await run(tree.msysShell, ["-c", MSYS_TAGGED_WINPIDS, "_", tree.tag]);
  return [...new Set(out.split(/\s+/).map(Number).filter(pid => Number.isInteger(pid) && pid > 0 && pid !== process.pid))];
}

async function killTagged(tree: ProcessTree): Promise<void> {
  await Promise.all((await taggedProcessIds(tree)).map(pid => run("taskkill", ["/pid", String(pid), "/T", "/F"])));
}

function waitExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(resolve => {
    const onExit = (): void => { clearTimeout(timer); resolve(true); };
    const timer = setTimeout(() => { child.off("exit", onExit); resolve(child.exitCode !== null || child.signalCode !== null); }, ms);
    child.once("exit", onExit);
  });
}

export function terminateChildProcess(child: ChildProcess, processGroup = false, tree?: ProcessTree): void {
  if (process.platform === "win32" && child.pid) {
    if (tree?.msysShell) void killTagged(tree);
    try {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      killer.once("error", () => { try { child.kill(); } catch { } });
      return;
    } catch { }
  }
  try { if (processGroup && child.pid) process.kill(-child.pid, "SIGTERM"); else child.kill("SIGTERM"); } catch { }
  const escalation = setTimeout(() => { try { if (processGroup && child.pid) process.kill(-child.pid, "SIGKILL"); else if (child.exitCode === null) child.kill("SIGKILL"); } catch {} }, 500);
  escalation.unref();
}

export const DEFAULT_BACKGROUND_TIMEOUT_MS = 30 * 60 * 1000;
export const MAX_BACKGROUND_TIMEOUT_MS = 24 * 60 * 60 * 1000;
export function parseBackgroundDuration(value: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/i.exec(value.trim());
  if (!match) return;
  const ms = Number(match[1]) * ({ ms: 1, s: 1000, m: 60000, h: 3600000 }[match[2]?.toLowerCase() ?? "m"] ?? 60000);
  return Number.isFinite(ms) && ms >= 0 && ms <= MAX_BACKGROUND_TIMEOUT_MS ? ms === 0 ? 0 : Math.max(1, Math.round(ms)) : undefined;
}


export type BgStatus = "running" | "done" | "failed" | "killed";

export interface BgTask {
  readonly id: string;
  readonly command: string;
  readonly description?: string;
  backgroundStartedAt?: number;
  backgroundTimeoutMs?: number;
  deadlineAt?: number;
  terminationReason?: "timeout" | "user" | "aborted" | "signal";
  timeoutPhase?: "foreground" | "background";
  foregroundLimitMs?: number;
  readonly cwd?: string;
  readonly sessionId?: string;
  readonly startedAt: number;
  pid?: number;
  endedAt?: number;
  status: BgStatus;
  exitCode?: number;
  output: string;
  detached?: boolean;
  survivors?: readonly SurvivingProcess[];
}
export type CompletionDelivery = (text: string) => boolean | (() => void);
export interface BackgroundCompletion {
  readonly id: string; readonly command: string; readonly description?: string; readonly status: BgStatus;
  readonly exitCode?: number; readonly terminationReason?: BgTask["terminationReason"]; readonly backgroundTimeoutMs?: number;
  readonly endedAt: number;
}

export interface ProcessSnapshot extends Readonly<BgTask> {
  readonly pid?: number;
  readonly placement: "foreground" | "background";
  readonly elapsedMs: number;
}

interface Foreground {
  readonly taskId: string;
  readonly sessionId?: string;
  background(): void;
}

const MAX_BG_OUTPUT = 50_000;
const MAX_COMPLETED_BACKGROUND = 20;
const KEPT_HEAD = 20_000;

export type BackgroundChange = "state" | "output";

class OutputBuffer {
  private parts: string[] = [];
  private length = 0;
  private head = "";
  private total = 0;
  push(chunk: string): void {
    if (!chunk) return;
    this.total += chunk.length;
    if (this.head.length < KEPT_HEAD) this.head += chunk.slice(0, KEPT_HEAD - this.head.length);
    if (chunk.length >= MAX_BG_OUTPUT) { this.keep(chunk); return; }
    this.parts.push(chunk);
    this.length += chunk.length;
    if (this.length > MAX_BG_OUTPUT * 2) this.compact();
  }
  set(text: string): void { this.head = text.slice(0, KEPT_HEAD); this.total = text.length; this.keep(text); }
  ends(): string {
    const all = this.text();
    if (this.total <= all.length) return all;
    const head = this.head.replace(/[\u{D800}-\u{DBFF}]$/u, "");
    const tail = all.slice(Math.max(all.length - (MAX_BG_OUTPUT - head.length), all.length - (this.total - head.length))).replace(/^[\u{DC00}-\u{DFFF}]/u, "");
    const omitted = this.total - head.length - tail.length;
    return omitted > 0 ? head + omittedMiddle(omitted) + tail : head + tail;
  }
  private keep(text: string): void { this.parts = text ? [text.slice(-MAX_BG_OUTPUT)] : []; this.length = this.parts[0]?.length ?? 0; }
  text(): string {
    if (this.parts.length > 1 || this.length > MAX_BG_OUTPUT) this.compact();
    return this.parts[0] ?? "";
  }
  private compact(): void {
    const tail = this.parts.join("").slice(-MAX_BG_OUTPUT);
    this.parts = tail ? [tail] : [];
    this.length = tail.length;
  }
}

export class BackgroundManager {
  private readonly tasks = new Map<string, BgTask>();
  private readonly children = new Map<string, ChildProcess>();
  private readonly processGroups = new Set<string>();
  private readonly sparing = new Set<string>();
  private readonly trees = new Map<string, ProcessTree>();
  private readonly deadlines = new Map<string, AwakeTimer>();
  private readonly completions = new Map<string, readonly BackgroundCompletion[]>();
  private readonly completionChannels = new Map<string, CompletionDelivery>();
  private readonly waiters = new Map<string, number>();
  private readonly retractions = new Map<string, () => void>();
  private readonly order: string[] = [];
  private readonly completedOrder: string[] = [];
  private seq = 0;
  private readonly foregrounds = new Map<string, Foreground>();
  private readonly changeCbs = new Set<(reason: BackgroundChange) => void>();
  private readonly buffers = new WeakMap<BgTask, OutputBuffer>();
  private readonly finishCbs = new Set<(task: BgTask) => void>();

  createTask(command: string, origin: { readonly cwd?: string; readonly sessionId?: string; readonly description?: string } = {}): BgTask {
    this.seq += 1;
    const id = `shell${this.seq}`;
    const buffer = new OutputBuffer();
    const task: BgTask = {
      id, command, startedAt: Date.now(), status: "running",
      get output(): string { return buffer.text(); }, set output(value: string) { buffer.set(value); },
      ...(origin.cwd ? { cwd: origin.cwd } : {}), ...(origin.sessionId ? { sessionId: origin.sessionId } : {}),
      ...(origin.description ? { description: origin.description.slice(0, 200) } : {}),
    };
    this.buffers.set(task, buffer);
    this.tasks.set(id, task);
    this.order.push(id);
    this.emitChange();
    return task;
  }

  setChild(id: string, child: ChildProcess, processGroup = false, tree?: ProcessTree): void {
    this.children.set(id, child);
    if (processGroup) this.processGroups.add(id);
    if (tree) this.trees.set(id, tree);
    const task = this.tasks.get(id);
    if (task) task.pid = child.pid;
    this.emitChange();
  }

  spareBackgroundOnTimeout(id: string): void { this.sparing.add(id); }

  appendOutput(id: string, chunk: string): void {
    const t = this.tasks.get(id);
    if (!t) return;
    const buffer = this.buffers.get(t);
    if (buffer) buffer.push(chunk); else t.output = (t.output + chunk).slice(-MAX_BG_OUTPUT);
    for (const callback of this.outputCallbacks) { try { callback(t, chunk); } catch {} }
    this.emitChange("output");
  }

  outputEnds(target: string | BgTask): string {
    const task = typeof target === "string" ? this.get(target) : target;
    return task ? this.buffers.get(task)?.ends() ?? task.output : "";
  }

  finishTask(id: string, status: BgStatus, exitCode?: number, reason?: BgTask["terminationReason"]): void {
    const t = this.tasks.get(id);
    if (!t || t.status !== "running") return;
    t.status = status;
    t.endedAt = Date.now();
    if (reason) t.terminationReason = reason;
    if (exitCode !== undefined) t.exitCode = exitCode;
    this.completedOrder.push(id);
    this.children.delete(id);
    this.processGroups.delete(id);
    this.trees.delete(id);
    this.sparing.delete(id);
    this.deadlines.get(id)?.clear(); this.deadlines.delete(id);
    if (t.detached && t.sessionId && !this.waiters.get(id)) {
      const item: BackgroundCompletion = { id, command: t.command.slice(0, 2000), description: t.description, status, exitCode,
        terminationReason: t.terminationReason, backgroundTimeoutMs: t.backgroundTimeoutMs, endedAt: t.endedAt };
      let delivered = false;
      try {
        const outcome = this.completionChannels.get(t.sessionId)?.(backgroundCompletionContext([item]));
        if (typeof outcome === "function") this.retractions.set(id, outcome);
        delivered = outcome === true || typeof outcome === "function";
      } catch { delivered = false; }
      if (!delivered) {
        this.completions.set(t.sessionId, [...(this.completions.get(t.sessionId) ?? []), item].slice(-30));
        while (this.completions.size > 100) this.completions.delete(this.completions.keys().next().value!);
      }
    }
    this.emitChange();
    for (const cb of this.finishCbs) cb(t);
    this.pruneHistory(id);
  }

  setForeground(fg: Foreground): void { this.foregrounds.set(fg.taskId, fg); }
  clearForeground(id?: string): void {
    if (id) this.foregrounds.delete(id); else this.foregrounds.clear();
  }
  private foreground(sessionId?: string): Foreground | undefined {
    return [...this.foregrounds.values()].findLast(fg => sessionId === undefined || fg.sessionId === sessionId);
  }
  hasForeground(sessionId?: string): boolean { return !!this.foreground(sessionId); }

  snapshots(sessionId?: string): readonly ProcessSnapshot[] {
    return [...this.tasks.values()].filter(task => sessionId === undefined || task.sessionId === sessionId)
      .map(task => ({ ...task, pid: this.children.get(task.id)?.pid ?? task.pid,
        placement: task.detached ? "background" as const : "foreground" as const,
        elapsedMs: Math.max(0, (task.endedAt ?? Date.now()) - task.startedAt) }));
  }

  requestTaskBackground(id: string): BgTask | null {
    id = this.get(id)?.id ?? id;
    const fg = this.foregrounds.get(id);
    if (!fg) return null;
    this.foregrounds.delete(id);
    const task = this.tasks.get(id);
    fg.background();
    if (task && !task.detached) this.markDetached(task.id);
    this.emitChange();
    return task ?? null;
  }

  markDetached(id: string, timeoutMs = DEFAULT_BACKGROUND_TIMEOUT_MS): void {
    const task = this.tasks.get(id);
    if (task && task.status === "running" && !task.detached) {
      task.detached = true; task.backgroundStartedAt = Date.now(); this.setBackgroundTimeout(id, timeoutMs);
    }
  }
  setBackgroundTimeout(id: string, timeoutMs: number): boolean {
    id = this.get(id)?.id ?? id;
    const task = this.tasks.get(id);
    if (!task?.detached || task.status !== "running" || !Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > MAX_BACKGROUND_TIMEOUT_MS) return false;
    this.deadlines.get(id)?.clear(); this.deadlines.delete(id);
    task.backgroundTimeoutMs = timeoutMs === 0 ? 0 : Math.max(1, Math.round(timeoutMs));
    const countedFrom = task.backgroundStartedAt ?? Date.now();
    task.deadlineAt = task.backgroundTimeoutMs ? countedFrom + sleepWatch.sleptSince(countedFrom) + task.backgroundTimeoutMs : undefined;
    if (task.deadlineAt !== undefined) {
      const timer = awakeTimeout(() => { task.timeoutPhase = "background"; this.kill(id, "timeout"); }, Math.max(0, task.deadlineAt - Date.now()));
      timer.unref(); this.deadlines.set(id, timer);
    }
    this.emitChange(); return true;
  }
  acknowledgeCompletion(id: string): void {
    const task = this.get(id); if (!task || task.status === "running") return;
    const retract = this.retractions.get(task.id); this.retractions.delete(task.id);
    try { retract?.(); } catch {}
    if (!task.sessionId) return;
    const queued = this.completions.get(task.sessionId);
    if (!queued) return;
    const rest = queued.filter(item => item.id !== task.id);
    if (rest.length) this.completions.set(task.sessionId, rest); else this.completions.delete(task.sessionId);
  }
  setCompletionChannel(sessionId: string, deliver: CompletionDelivery | undefined): void {
    if (deliver) this.completionChannels.set(sessionId, deliver); else this.completionChannels.delete(sessionId);
  }
  drainCompletions(sessionId: string): readonly BackgroundCompletion[] {
    const items = this.completions.get(sessionId) ?? []; this.completions.delete(sessionId); return items;
  }

  requestBackground(sessionId?: string): BgTask | null {
    const fg = this.foreground(sessionId);
    if (!fg) return null;
    return this.requestTaskBackground(fg.taskId);
  }

  kill(id: string, reason: BgTask["terminationReason"] = "user"): boolean {
    id = this.get(id)?.id ?? id;
    const child = this.children.get(id);
    if (!child) return false;
    const survivors = reason === "timeout" && this.sparing.has(id) && child.pid ? stopForegroundProcesses(child.pid) : undefined;
    const task = this.tasks.get(id);
    if (survivors && task) task.survivors = survivors;
    else terminateChildProcess(child, this.processGroups.has(id), this.trees.get(id));
    this.finishTask(id, "killed", undefined, reason);
    return true;
  }

  async stop(id: string, reason: BgTask["terminationReason"] = "user"): Promise<"stopped" | "not-running" | "survived"> {
    id = this.get(id)?.id ?? id;
    const child = this.children.get(id);
    if (!child) return "not-running";
    const tree = this.trees.get(id);
    this.kill(id, reason);
    if (!await waitExit(child, 3_000)) return "survived";
    if (process.platform !== "win32" || !tree?.msysShell) return "stopped";
    if ((await taggedProcessIds(tree)).length) {
      await killTagged(tree);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return (await taggedProcessIds(tree)).length ? "survived" : "stopped";
  }

  get(id: string): BgTask | undefined { return this.tasks.get(id.replace(/^bg(?=\d+$)/, "shell")); }

  async waitForTask(id: string, signal: AbortSignal, options: {
    readonly timeoutMs?: number;
    readonly interrupted?: () => boolean;
  } = {}): Promise<void> {
    signal.throwIfAborted();
    id = this.get(id)?.id ?? id;
    const task = this.tasks.get(id);
    if (!task || task.status !== "running" || options.interrupted?.()) return;
    this.waiters.set(id, (this.waiters.get(id) ?? 0) + 1);
    const release = () => { const count = (this.waiters.get(id) ?? 1) - 1; if (count > 0) this.waiters.set(id, count); else this.waiters.delete(id); };
    try { await new Promise<void>((resolve, reject) => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      let interruptCheck: ReturnType<typeof setInterval> | undefined;
      const cleanup = (): void => {
        unsubscribe();
        signal.removeEventListener("abort", abort);
        clearTimeout(timeout);
        clearInterval(interruptCheck);
      };
      const finish = (): void => { cleanup(); resolve(); };
      const abort = (): void => { cleanup(); reject(signal.reason); };
      const unsubscribe = this.onFinish(completed => { if (completed.id === id) finish(); });
      signal.addEventListener("abort", abort, { once: true });
      if (options.timeoutMs !== undefined) timeout = setTimeout(finish, options.timeoutMs);
      if (options.interrupted) interruptCheck = setInterval(() => {
        if (options.interrupted?.()) finish();
      }, 100);
      if (signal.aborted) abort();
      else if (task.status !== "running") finish();
    }); } finally { release(); }
  }

  list(): readonly BgTask[] {
    return this.order
      .map((id) => this.tasks.get(id))
      .filter((t): t is BgTask => Boolean(t?.detached));
  }
  running(): readonly BgTask[] { return this.list().filter((t) => t.status === "running"); }

  private readonly outputCallbacks = new Set<(task: BgTask, chunk: string) => void>();
  onOutput(cb: (task: BgTask, chunk: string) => void): () => void { this.outputCallbacks.add(cb); return () => { this.outputCallbacks.delete(cb); }; }
  onChange(cb: (reason: BackgroundChange) => void): () => void { this.changeCbs.add(cb); return () => this.changeCbs.delete(cb); }
  onFinish(cb: (task: BgTask) => void): () => void { this.finishCbs.add(cb); return () => this.finishCbs.delete(cb); }

  private emitChange(reason: BackgroundChange = "state"): void { for (const cb of this.changeCbs) try { cb(reason); } catch { } }

  private pruneHistory(latestId: string): void {
    const completedDetached = this.completedOrder.filter((id) => {
      const task = this.tasks.get(id);
      return Boolean(task?.detached && task.status !== "running");
    });
    const retainedDetached = new Set(completedDetached.slice(-MAX_COMPLETED_BACKGROUND));
    const keep = new Set(
      this.order.filter((id) => {
        const task = this.tasks.get(id);
        if (!task) return false;
        if (task.status === "running") return true;
        if (task.detached) return retainedDetached.has(id);
        return id === latestId;
      }),
    );
    for (const id of this.order) {
      if (!keep.has(id)) this.tasks.delete(id);
    }
    const retainedOrder = this.order.filter((id) => keep.has(id));
    this.order.splice(0, this.order.length, ...retainedOrder);
    const retainedCompleted = this.completedOrder.filter(id => keep.has(id));
    this.completedOrder.splice(0, this.completedOrder.length, ...retainedCompleted);
  }
}

export const backgroundManager = new BackgroundManager();
