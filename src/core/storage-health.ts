import { resolve } from "node:path";

export interface StorageTarget {
  readonly directory: string;
  readonly sessionId: string;
  readonly kind: "transcript" | "usage" | "queue" | "model-context";
}

export interface StorageIssue extends StorageTarget {
  readonly code: string;
  readonly recovered: boolean;
}

export class StorageHealth {
  private readonly issues = new Map<string, StorageIssue>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly recoveryMs = 5_000) {}

  snapshot(directory: string): readonly StorageIssue[] {
    const base = resolve(directory);
    return [...this.issues.values()].filter(issue => issue.directory === base);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  write<T>(target: StorageTarget, operation: () => T): T {
    let result: T;
    try { result = operation(); }
    catch (error) { this.failure(target, error); throw error; }
    this.success(target);
    return result;
  }

  failure(target: StorageTarget, error: unknown): void {
    const raw = error && typeof error === "object" && "code" in error ? error.code : undefined;
    const code = typeof raw === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(raw) ? raw : "UNKNOWN";
    const key = this.key(target);
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    const previous = this.issues.get(key);
    if (previous?.code === code && !previous.recovered) return;
    this.issues.set(key, { ...target, directory: resolve(target.directory), code, recovered: false });
    this.changed();
  }

  private success(target: StorageTarget): void {
    const key = this.key(target);
    const issue = this.issues.get(key);
    if (!issue || issue.recovered) return;
    this.issues.set(key, { ...issue, recovered: true });
    const timer = setTimeout(() => {
      this.timers.delete(key);
      this.issues.delete(key);
      this.changed();
    }, this.recoveryMs);
    timer.unref();
    this.timers.set(key, timer);
    this.changed();
  }

  private key(target: StorageTarget): string {
    return `${resolve(target.directory)}\n${target.sessionId}\n${target.kind}`;
  }

  private changed(): void {
    for (const listener of this.listeners) {
      try { listener(); } catch { }
    }
  }
}

export const storageHealth = new StorageHealth();
