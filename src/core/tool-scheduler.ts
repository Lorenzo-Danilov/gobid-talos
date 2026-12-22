import type { ToolCallPart } from "./types.js";

export function toolConcurrency(env: NodeJS.ProcessEnv): number {
  const raw = env["TALOS_TOOL_CONCURRENCY"];
  if (!raw?.trim()) return 4;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? Math.min(16, Math.floor(value)) : 4;
}

export const WHOLE_WORKSPACE = "*";

export interface ToolResource {
  readonly key: string;
  readonly write: boolean;
}

export interface ScheduleOptions<T> {
  readonly concurrency: number;
  readonly parallel: (call: ToolCallPart) => boolean;
  readonly run: (call: ToolCallPart) => Promise<T>;
  readonly resource?: (call: ToolCallPart) => ToolResource | undefined;
}

function conflict(a: ToolResource | undefined, b: ToolResource | undefined): boolean {
  if (!a || !b || (!a.write && !b.write)) return false;
  return a.key === b.key || a.key === WHOLE_WORKSPACE || b.key === WHOLE_WORKSPACE;
}

class CallPool<T> {
  committed = 0;
  private next = 0;
  private barrier = -1;
  private stopped = false;
  private fault: { readonly reason: unknown } | undefined;
  private wake: () => void = () => {};
  private readonly running = new Map<number, { readonly resource: ToolResource | undefined; readonly done: Promise<void> }>();
  private readonly outcomes = new Map<number, PromiseSettledResult<T>>();

  constructor(private readonly calls: readonly ToolCallPart[], private readonly limit: number, private readonly options: ScheduleOptions<T>) {}

  launch(): void {
    while (!this.stopped && this.next < this.calls.length && this.running.size < this.limit && this.barrier < this.committed) {
      const call = this.calls[this.next]!;
      if (this.limit === 1 || !this.options.parallel(call)) {
        if (this.committed < this.next) return;
        this.barrier = this.next;
        this.start(this.next++, call, undefined);
        return;
      }
      const resource = this.options.resource?.(call);
      if ([...this.running.values()].some((other) => conflict(resource, other.resource))) return;
      this.start(this.next++, call, resource);
    }
  }

  async outcome(index: number): Promise<T> {
    while (!this.outcomes.has(index)) {
      if (this.fault) throw this.fault.reason;
      await new Promise<void>((resolve) => { this.wake = resolve; });
    }
    const outcome = this.outcomes.get(index)!;
    this.outcomes.delete(index);
    if (outcome.status === "rejected") throw outcome.reason;
    return outcome.value;
  }

  async drain(): Promise<void> {
    this.stopped = true;
    await Promise.all([...this.running.values()].map((entry) => entry.done));
  }

  private start(index: number, call: ToolCallPart, resource: ToolResource | undefined): void {
    const settle = (outcome: PromiseSettledResult<T>): void => {
      this.running.delete(index);
      this.outcomes.set(index, outcome);
      if (outcome.status === "rejected") this.stopped = true;
      try { this.launch(); } catch (reason) { this.stopped = true; this.fault ??= { reason }; }
      this.wake();
    };
    const done = Promise.resolve().then(() => this.options.run(call))
      .then((value) => settle({ status: "fulfilled", value }), (reason: unknown) => settle({ status: "rejected", reason }));
    this.running.set(index, { resource, done });
  }
}

export async function* scheduleToolCalls<T>(
  calls: readonly ToolCallPart[],
  options: ScheduleOptions<T>,
): AsyncGenerator<{ readonly call: ToolCallPart; readonly result: T }> {
  const limit = Number.isFinite(options.concurrency)
    ? Math.max(1, Math.min(16, Math.floor(options.concurrency))) : 1;
  const pool = new CallPool(calls, limit, options);
  try {
    for (const [index, call] of calls.entries()) {
      pool.launch();
      yield { call, result: await pool.outcome(index) };
      pool.committed = index + 1;
    }
  } finally {
    await pool.drain();
  }
}
