import type { SessionUsageRecord } from "../core/session-usage.js";
import { idleCompactionPolicy } from "./idle-compaction-policy.js";
import { tr } from "./i18n.js";

const DEFAULT_MIN_TOKENS = 100_000;

export interface ResumeCacheWarning {
  readonly tokens: number;
  readonly idleMinutes: number;
  readonly text: string;
}

export function resumeCacheWarning(records: readonly SessionUsageRecord[], sessionId: string,
  env: NodeJS.ProcessEnv, now = Date.now()): ResumeCacheWarning | undefined {
  const raw = env["TALOS_RESUME_WARN_MIN_TOKENS"]?.trim();
  const configured = raw ? Number(raw) : NaN;
  if (configured === 0) return undefined;
  const minTokens = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_MIN_TOKENS;
  let last: SessionUsageRecord | undefined;
  for (const record of records) {
    if (record.sessionId !== sessionId || (record.purpose && record.purpose !== "context") || !record.usage) continue;
    if (!last || record.at > last.at) last = record;
  }
  if (!last?.usage) return undefined;
  const usage = last.usage;
  const tokens = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  if (tokens < minTokens) return undefined;
  const ttl = usage.cacheTtlMs ?? idleCompactionPolicy(last, env).cacheTtlMs;
  if (!ttl) return undefined;
  const idle = now - last.at;
  if (idle <= ttl) return undefined;
  const idleMinutes = Math.round(idle / 60_000);
  const k = Math.round(tokens / 1000);
  const text = tr(
    "Sessione ferma da {idle}: la cache è scaduta e il prossimo messaggio rimanda circa {k}k token senza sconto. Puoi continuare, compattare prima con /compact o aprire una chat nuova con /new.",
    "Session idle for {idle}: the cache has expired and the next message resends about {k}k tokens at full price. Continue, compact first with /compact, or start a new chat with /new.",
    { idle: idleMinutes >= 120 ? `${Math.round(idleMinutes / 60)} h` : `${idleMinutes} min`, k: String(k) });
  return { tokens, idleMinutes, text };
}
