import { AsyncLocalStorage } from "node:async_hooks";
interface Entry {
  readonly signal: AbortSignal;
  readonly run: (signal: AbortSignal) => Promise<unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly cleanup: () => void;
}

export class CommandQueue {
  private readonly storage = new AsyncLocalStorage<{ active: boolean }>();
  detached<T>(work: () => Promise<T>): Promise<T> { return this.storage.run({ active: false }, work); }
  get ownsCurrent(): boolean { return this.storage.getStore()?.active === true; }
  constructor(private readonly onQueued?: () => void) {}
  get pending(): number { return this.entries.length; }
  get isClosed(): boolean { return this.closed; }
  cancelPending(reason: unknown): void {
    const entries = this.entries; this.entries = [];
    for (const entry of entries) { entry.cleanup(); entry.reject(reason); }
  }
  private entries: readonly Entry[] = [];
  private draining = false;
  private closed = false;
  private readonly lifetime = new AbortController();
  async enqueue(run: Entry["run"], signal: AbortSignal): Promise<unknown> { return this.schedule(run, signal).result; }
  schedule(run: Entry["run"], signal: AbortSignal): { readonly result: Promise<unknown> } {
    if (this.closed) throw new Error("Coda comandi chiusa");
    signal = AbortSignal.any([signal, this.lifetime.signal]);
    signal.throwIfAborted();
    if (this.entries.length >= 64) throw new Error("Troppi comandi in attesa");
    const result = new Promise((resolve, reject) => {
      const abort = () => { this.entries = this.entries.filter(value => value !== entry); entry.cleanup(); reject(signal.reason); };
      const entry: Entry = { run, signal, resolve, reject, cleanup: () => signal.removeEventListener("abort", abort) };
      this.entries = [...this.entries, entry]; signal.addEventListener("abort", abort, { once: true });
      try { this.onQueued?.(); } catch (error) { this.entries = this.entries.filter(value => value !== entry); entry.cleanup(); reject(error); }
    });
    return { result };
  }
  async drain(start: (task: (signal: AbortSignal) => Promise<void>) => Promise<boolean>): Promise<void> {
    if (this.closed || this.draining || !this.entries.length) return;
    this.draining = true;
    const entry = this.entries[0]!;
    try {
      await start(async hostSignal => {
        if (this.closed || entry.signal.aborted || !this.entries.includes(entry)) return;
        this.entries = this.entries.filter(value => value !== entry);
        const signal = AbortSignal.any([entry.signal, hostSignal]);
        const abort = () => entry.reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        const lease = { active: true };
        try { signal.throwIfAborted(); entry.resolve(await this.storage.run(lease, () => entry.run(signal))); }
        catch (error) { entry.reject(error); }
        finally { lease.active = false; entry.cleanup(); signal.removeEventListener("abort", abort); }
      });
    } catch (error) {
      this.entries = this.entries.filter(value => value !== entry); entry.cleanup(); entry.reject(error);
    } finally { this.draining = false; }
  }
  close(): void {
    this.closed = true;
    this.lifetime.abort(new Error("Sessione chiusa prima dell’esecuzione del comando"));
    const entries = this.entries; this.entries = [];
    for (const entry of entries) { entry.cleanup(); entry.reject(new Error("Sessione chiusa prima dell’esecuzione del comando")); }
  }
}
