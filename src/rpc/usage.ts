import type { PlanLimits } from "../core/types.js";
import { readSessionUsage, type SessionUsageRecord } from "../core/session-usage.js";

export interface RpcUsageReport {
  readonly providerId: string | null;
  readonly limits: PlanLimits | null;
  readonly session: {
    readonly requests: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly costUsd: number;
  };
}

export const USAGE_FALLBACK_SESSIONS = 5;

function providerOf(model: string): string | null {
  const slash = model.indexOf("/");
  return slash > 0 ? model.slice(0, slash) : null;
}

function latestLimits(records: readonly SessionUsageRecord[], providerId: string | null): PlanLimits | null {
  let best: PlanLimits | null = null;
  for (const record of records) {
    const limits = record.limits;
    if (!limits || (providerId && limits.providerId !== providerId)) continue;
    if (!best || limits.capturedAt >= best.capturedAt) best = limits;
  }
  return best;
}

export function usageReport(
  sessionDir: string,
  sessionId: string,
  model: string,
  recentSessionIds: () => readonly string[] = () => [],
  read: typeof readSessionUsage = readSessionUsage,
): RpcUsageReport {
  const providerId = providerOf(model);
  const records = read(sessionDir, sessionId).records;
  let limits = latestLimits(records, providerId);
  if (!limits) {
    for (const other of recentSessionIds().filter((id) => id !== sessionId).slice(0, USAGE_FALLBACK_SESSIONS)) {
      const found = latestLimits(read(sessionDir, other).records, providerId);
      if (found && (!limits || found.capturedAt > limits.capturedAt)) limits = found;
    }
  }
  const session = records.reduce(
    (total, record) => ({
      requests: total.requests + 1,
      inputTokens: total.inputTokens + (record.usage?.inputTokens ?? 0),
      outputTokens: total.outputTokens + (record.usage?.outputTokens ?? 0),
      cacheReadTokens: total.cacheReadTokens + (record.usage?.cacheReadTokens ?? 0),
      costUsd: total.costUsd + (record.usage?.costUsd ?? 0),
    }),
    { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
  );
  return { providerId: limits?.providerId ?? providerId, limits, session };
}
