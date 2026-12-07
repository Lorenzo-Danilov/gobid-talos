import { AsyncLocalStorage } from "node:async_hooks";

interface Lease { active: boolean }

export class SessionExecution {
  get busy(): boolean { return this.pending > 0; }
  whenIdle(): Promise<void> { return this.tail; }
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;
  private current: Lease | undefined;
  private readonly storage = new AsyncLocalStorage<Lease>();

  async run<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted();
    const held = this.storage.getStore();
    if (held?.active && held === this.current) return work();
    const before = this.tail; let release!: () => void;
    const completion = new Promise<void>(resolve => { release = resolve; });
    this.tail = before.then(() => completion); this.pending++;
    let cancel!: (reason: unknown) => void;
    const aborted = new Promise<never>((_, reject) => { cancel = reject; });
    const onAbort = () => cancel(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    let lease: Lease | undefined;
    try {
      await Promise.race([before, aborted]); signal.throwIfAborted();
      lease = { active: true }; this.current = lease;
      return await this.storage.run(lease, work);
    } finally {
      if (lease) { lease.active = false; if (this.current === lease) this.current = undefined; }
      signal.removeEventListener("abort", onAbort); this.pending--; release();
    }
  }

  async tryRun(work: () => Promise<void>, signal: AbortSignal): Promise<boolean> {
    if (this.pending) return false;
    await this.run(work, signal); return true;
  }
}
