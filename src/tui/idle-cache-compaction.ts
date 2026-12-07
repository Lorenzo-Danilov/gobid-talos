import type { IdleCompactionPolicy } from "./idle-compaction-policy.js";
import type { SessionUsageRecord } from "../core/session-usage.js";

export interface IdleCacheSnapshot {
  readonly sessionId: string;
  readonly model: string;
  readonly head: string | null;
  readonly enabled: boolean;
  readonly idle: boolean;
  readonly record?: SessionUsageRecord;
}

export class IdleCacheCompaction {
  private readonly initializedAt: number;
  private seen?: string;
  private lease?: { sessionId: string; model: string; expires: number; due: number; head: string; reason: "cache" | "idle" };
  private running = false;
  private readonly ttls = new Map<string, number>();
  constructor(
    private readonly snapshot: () => IdleCacheSnapshot,
    private readonly compact: (reason: "cache" | "idle") => Promise<void>,
    private readonly configuredTtl: (record: SessionUsageRecord) => number | IdleCompactionPolicy | undefined = () => undefined,
    private readonly now: () => number = Date.now,
  ) { this.initializedAt = this.now(); }

  async tick(): Promise<void> {
    if (this.running) return;
    const state = this.snapshot(), record = state.record;
    if (!state.enabled) { this.lease = undefined; this.seen = record?.id; return; }
    if (record && record.id !== this.seen) {
      this.seen = record.id;
      this.lease = undefined;
      const key = `${record.sessionId}:${record.providerId}:${record.model}`;
      const configured = this.configuredTtl(record);
      const policy = typeof configured === "number" ? { cacheTtlMs: configured } : configured;
      const reported = record.usage?.cacheTtlMs;
      if (reported && Number.isFinite(reported) && reported > 0) this.ttls.set(key, reported);
      const ttl = reported ?? this.ttls.get(key) ?? policy?.cacheTtlMs;
      const cached = (record.usage?.cacheReadTokens ?? 0) + (record.usage?.cacheWriteTokens ?? 0);
      if (!state.head || record.sessionId !== state.sessionId || record.model !== state.model) return;
      if (ttl && Number.isFinite(ttl) && ttl > 0 && cached > 0) {
        const started = record.requestStartedAt;
        const expires = (started !== undefined && Number.isFinite(started) && started <= record.at ? started : record.at) + ttl;
        this.lease = { sessionId: state.sessionId, model: state.model, head: state.head,
          expires, due: expires - Math.min(120_000, ttl * 0.2), reason: "cache" };
      } else if (policy?.idleAfterMs && Number.isFinite(policy.idleAfterMs) && policy.idleAfterMs > 0) {
        this.lease = { sessionId: state.sessionId, model: state.model, head: state.head,
          due: Math.max(record.at, this.initializedAt) + policy.idleAfterMs, expires: Infinity, reason: "idle" };
      }
    }
    const lease = this.lease;
    if (!lease) return;
    if (lease.sessionId !== state.sessionId || lease.model !== state.model || lease.head !== state.head || this.now() >= lease.expires) {
      this.lease = undefined; return;
    }
    if (!state.idle || this.now() < lease.due) return;
    this.lease = undefined;
    this.running = true;
    try { await this.compact(lease.reason); }
    finally {
      this.seen = this.snapshot().record?.id;
      this.running = false;
    }
  }
}
