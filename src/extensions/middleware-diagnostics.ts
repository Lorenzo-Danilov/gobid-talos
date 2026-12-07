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

export class MiddlewareDiagnostics {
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
