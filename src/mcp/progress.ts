import { sanitizeText } from "../core/text-sanitize.js";

export interface McpProgress { readonly progress: number; readonly total?: number; readonly message?: string }

export const MCP_CALL_IDLE_MS = 120_000;
const DEFAULT_MAX_MINUTES = 30;
const DISPLAY_INTERVAL_MS = 250;
const amount = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) ? value : undefined;

export function progressMaxMs(env: NodeJS.ProcessEnv): number {
  const minutes = Number(env["TALOS_MCP_PROGRESS_MAX_MINUTES"]);
  return (Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 24 * 60) : DEFAULT_MAX_MINUTES) * 60_000;
}

export function oneLineMessage(text: string, limit = 200): string {
  const line = sanitizeText(text.slice(0, limit * 4)).replace(/\s+/g, " ").trim();
  return line.length > limit ? line.slice(0, limit - 1) + "…" : line;
}

export function progressText({ progress, total, message }: McpProgress): string {
  const share = total !== undefined && total > 0 ? Math.max(0, Math.min(100, Math.round(progress / total * 100))) + "%" : message ? "" : String(progress);
  return [share, message].filter(Boolean).join(" · ");
}

export class ProgressTracker {
  private last?: number;
  private recent?: McpProgress;
  private readonly listeners = new Set<(progress: McpProgress) => void>();
  constructor(readonly token: string, private readonly release: () => void) {}
  subscribe(listener: (progress: McpProgress) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  receive(params: Readonly<Record<string, unknown>>): void {
    const progress = amount(params["progress"]);
    if (progress === undefined || this.last !== undefined && progress <= this.last) return;
    this.last = progress;
    const total = amount(params["total"]), message = typeof params["message"] === "string" ? oneLineMessage(params["message"]) : "";
    const update: McpProgress = { progress, ...(total !== undefined ? { total } : {}), ...(message ? { message } : {}) };
    this.recent = update;
    for (const listener of [...this.listeners]) listener(update);
  }
  get latest(): McpProgress | undefined { return this.recent; }
  restart(): void { this.last = undefined; }
  close(): void { this.listeners.clear(); this.release(); }
}

export class ProgressRegistry {
  private next = 0;
  private readonly trackers = new Map<string, ProgressTracker>();
  open(): ProgressTracker {
    const token = `talos-${++this.next}`, tracker = new ProgressTracker(token, () => { this.trackers.delete(token); });
    this.trackers.set(token, tracker);
    return tracker;
  }
  receive(params: Readonly<Record<string, unknown>>): void { this.trackers.get(String(params["progressToken"]))?.receive(params); }
}

export class RenewableDeadline {
  private readonly controller = new AbortController();
  private readonly limit: ReturnType<typeof setTimeout>;
  private idle?: ReturnType<typeof setTimeout>;
  private holds = 0;
  constructor(private readonly idleMs: number, maxMs: number) {
    this.limit = setTimeout(() => this.expire(), maxMs);
    this.limit.unref();
    this.renew();
  }
  get signal(): AbortSignal { return this.controller.signal; }
  renew(): void {
    clearTimeout(this.idle);
    if (this.holds || this.controller.signal.aborted) return;
    this.idle = setTimeout(() => this.expire(), this.idleMs);
    this.idle.unref();
  }
  hold(): () => void {
    this.holds++; clearTimeout(this.idle);
    return () => { this.holds--; this.renew(); };
  }
  close(): void { clearTimeout(this.idle); clearTimeout(this.limit); this.holds = Infinity; }
  private expire(): void { this.controller.abort(new DOMException("Richiesta MCP scaduta", "TimeoutError")); }
}

export function progressDisplay(show: (text: string) => void, intervalMs = DISPLAY_INTERVAL_MS): { update(text: string): void; close(): void } {
  let shown = "", waiting = "", at = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const flush = (): void => {
    clearTimeout(timer); timer = undefined;
    if (!waiting || waiting === shown) return;
    shown = waiting; at = Date.now(); show(shown + "\n");
  };
  return {
    update: text => {
      waiting = text;
      const wait = at + intervalMs - Date.now();
      if (wait <= 0) flush(); else if (!timer) { timer = setTimeout(flush, wait); timer.unref(); }
    },
    close: flush,
  };
}
