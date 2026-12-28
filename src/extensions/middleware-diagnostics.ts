export interface LingeringHook {
  readonly id: number;
  readonly plugin: string;
  readonly event: string;
  readonly phase: "handler" | "catch";
  readonly reason: "timeout" | "cancelled" | "unloaded";
  readonly abandonedAt: number;
}
export interface MiddlewareDiagnosticSnapshot {
  readonly hooks: readonly LingeringHook[];
  readonly omitted: number;
}

export interface SkippedHook { readonly plugin: string; readonly event: string; readonly message: string; readonly count: number; readonly at: number }

export class MiddlewareDiagnostics {
  private readonly failures = new Map<string, SkippedHook>();
  skipped(): readonly SkippedHook[] { return [...this.failures.values()].reverse(); }
  skip(plugin: string, event: string, error: unknown): void {
    const key = plugin + "\0" + event, count = (this.failures.get(key)?.count ?? 0) + 1;
    this.failures.delete(key);
    if (this.failures.size >= this.limit) this.failures.delete(this.failures.keys().next().value!);
    this.failures.set(key, Object.freeze({ plugin, event, message: (error instanceof Error ? error.message : String(error)).slice(0, 500), count, at: Date.now() }));
  }
  private readonly hooks = new Map<number, LingeringHook>();
  private omitted = 0;
  private sequence = 0;
  constructor(private readonly limit = 128) {}
  snapshot(): MiddlewareDiagnosticSnapshot {
    return Object.freeze({ hooks: Object.freeze([...this.hooks.values()]), omitted: this.omitted });
  }
  observe(task: Promise<unknown>, identity: Pick<LingeringHook, "plugin" | "event" | "phase">) {
    const id = ++this.sequence;
    let settled = false, abandoned = false, omitted = false;
    const done = () => {
      settled = true;
      if (!abandoned) return;
      if (omitted) this.omitted--; else this.hooks.delete(id);
    };
    void task.then(done, done);
    return { abandon: (reason: LingeringHook["reason"]) => {
      if (settled || abandoned) return;
      abandoned = true;
      if (this.hooks.size >= this.limit) { omitted = true; this.omitted++; return; }
      this.hooks.set(id, Object.freeze({ ...identity, id, reason, abandonedAt: Date.now() }));
    } };
  }
}
