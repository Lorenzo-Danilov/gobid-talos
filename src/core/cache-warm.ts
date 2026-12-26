import { randomUUID } from "node:crypto";
import { claudeCacheTtl } from "../providers/anthropic.js";
import type { RunBudget } from "./run-budget.js";
import { CACHE_WARM, switchEnabled } from "./saved-switch.js";
import { saveSessionUsage, type SessionUsageRecord } from "./session-usage.js";
import type { CompletionRequest, EventSink, Provider, Usage } from "./types.js";

export interface WarmCache {
  readonly provider: Provider;
  readonly request: CompletionRequest;
  readonly usage: Usage | undefined;
  readonly requestedAt: number;
  readonly env: NodeJS.ProcessEnv;
  readonly budget?: RunBudget;
  readonly sessionDir: string;
  readonly sessionId: string;
  readonly sink: EventSink;
  readonly rest?: RestLimits;
}

export interface RestLimits {
  readonly allows: (expected: Usage) => boolean;
  readonly spent: (usage: Usage) => void;
  readonly ended: () => void;
}

const EXPIRING_CACHES: ReadonlySet<string> = new Set(["anthropic", "claude-code"]);
const SMALLEST_PREFIX = 20_000, DEFAULT_RENEWALS = 5, MOST_RENEWALS = 10;
const LONGEST_MARGIN_MS = 30_000, RENEWAL_TIMEOUT_MS = 30_000;
const NEXT_REQUESTS_TO_AFFORD = 2;

export function warmRenewals(env: NodeJS.ProcessEnv): number {
  const own = Number(env["TALOS_CACHE_WARM_MAX"]?.trim() || DEFAULT_RENEWALS);
  return Number.isInteger(own) && own > 0 ? Math.min(own, MOST_RENEWALS) : DEFAULT_RENEWALS;
}

export function warmRequest(request: CompletionRequest, signal: AbortSignal): CompletionRequest {
  const content = Object.fromEntries(Object.entries(request).filter(([, value]) => typeof value !== "function")) as unknown as CompletionRequest;
  return { ...content, maxTokens: 1, usagePurpose: "auxiliary", signal };
}

export function keepCacheWarm(cache: WarmCache): () => void {
  const { provider, request, usage, env, budget } = cache;
  const prefix = (usage?.cacheReadTokens ?? 0) + (usage?.cacheWriteTokens ?? 0);
  if (!EXPIRING_CACHES.has(provider.id) || prefix < SMALLEST_PREFIX || !cache.rest && !switchEnabled(env, CACHE_WARM)) { cache.rest?.ended(); return () => {}; }
  const model = request.model.startsWith(`${provider.id}/`) ? request.model : `${provider.id}/${request.model}`;
  const ttlMs = usage?.cacheTtlMs ?? (claudeCacheTtl(env) === "1h" ? 3_600_000 : 300_000);
  const leadMs = ttlMs - Math.min(LONGEST_MARGIN_MS, ttlMs / 5);
  const expected: Usage = { inputTokens: 0, outputTokens: 1, cacheReadTokens: prefix };
  const stop = new AbortController(), most = cache.rest ? Infinity : warmRenewals(env);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const chargeUnfinished = async (startedAt: number): Promise<void> => {
    cache.rest?.spent(expected);
    await budget?.charge(provider.id, model, expected);
    const record: SessionUsageRecord = { id: randomUUID(), sessionId: cache.sessionId, providerId: provider.id, model, at: Date.now(), requestStartedAt: startedAt, purpose: "auxiliary", usage: expected };
    cache.sink({ type: "usage", record, persisted: saveSessionUsage(cache.sessionDir, cache.sessionId, record) });
  };
  const renew = async (warmedAt: number, done: number): Promise<boolean> => {
    if (stop.signal.aborted || request.signal.aborted || Date.now() >= warmedAt + ttlMs) return false;
    if (cache.rest && !cache.rest.allows(expected)) return false;
    if (budget && !await budget.affords(provider.id, model, expected, NEXT_REQUESTS_TO_AFFORD) || stop.signal.aborted) return false;
    const signal = AbortSignal.any([stop.signal, request.signal, AbortSignal.timeout(RENEWAL_TIMEOUT_MS)]), startedAt = Date.now();
    const turn = await provider.complete(warmRequest(request, signal)).catch(() => undefined);
    if (signal.aborted && !turn?.usage) { await chargeUnfinished(startedAt); return false; }
    if (turn?.usage) cache.rest?.spent(turn.usage);
    return Boolean(turn && turn.stopReason !== "error" && (turn.usage?.cacheReadTokens ?? 0) >= prefix / 2) && schedule(startedAt, done + 1);
  };
  const schedule = (warmedAt: number, done: number): boolean => {
    if (stop.signal.aborted || done >= most || cache.rest && !cache.rest.allows(expected)) return false;
    timer = setTimeout(() => { void renew(warmedAt, done).catch(() => false).then(again => { if (!again) cache.rest?.ended(); }); }, Math.max(0, warmedAt + leadMs - Date.now()));
    timer.unref?.();
    return true;
  };
  if (!schedule(cache.requestedAt, 0)) cache.rest?.ended();
  return () => { clearTimeout(timer); stop.abort(); };
}
