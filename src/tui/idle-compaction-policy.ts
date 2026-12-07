import type { SessionUsageRecord } from "../core/session-usage.js";
import { claudeCacheTtl } from "../providers/anthropic.js";

export interface IdleCompactionPolicy {
  readonly cacheTtlMs?: number;
  readonly idleAfterMs?: number;
}

function milliseconds(value: string | undefined): number | undefined {
  if (value === undefined || !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export function idleCompactionPolicy(record: SessionUsageRecord, env: NodeJS.ProcessEnv): IdleCompactionPolicy {
  const suffix = record.providerId.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const ttl = milliseconds(env[`TALOS_PROMPT_CACHE_TTL_MS_${suffix}`])
    ?? milliseconds(env.TALOS_PROMPT_CACHE_TTL_MS);
  const idleAfterMs = milliseconds(env[`TALOS_IDLE_COMPACT_AFTER_MS_${suffix}`])
    ?? milliseconds(env.TALOS_IDLE_COMPACT_AFTER_MS) ?? 240_000;
  const cacheTtlMs = ttl ?? (record.providerId === "anthropic" || record.providerId === "claude-code"
    ? claudeCacheTtl(env) === "1h" ? 3_600_000 : 300_000 : undefined);
  return { ...(cacheTtlMs ? { cacheTtlMs } : {}), ...(idleAfterMs ? { idleAfterMs } : {}) };
}
