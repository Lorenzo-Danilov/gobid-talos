import type { SessionUsageRecord } from "../core/session-usage.js";
import type { EstimateCostFn } from "./cost-tracker.js";
import { isSubscription } from "./session-usage.js";

export interface ModelSpend {
  readonly model: string;
  readonly reported: number;
  readonly hasReported: boolean;
  readonly input: number;
  readonly output: number;
}

export interface AgentCost {
  readonly usd: number;
  readonly estimated: boolean;
  readonly partial: boolean;
}

export function addSpend(spend: readonly ModelSpend[], record: SessionUsageRecord): readonly ModelSpend[] {
  const { usage, model } = record;
  if (!usage || isSubscription(record.providerId)) return spend;
  const current = spend.find((item) => item.model === model) ?? { model, reported: 0, hasReported: false, input: 0, output: 0 };
  const reported = usage.costUsd !== undefined && Number.isFinite(usage.costUsd) && usage.costUsd >= 0 ? usage.costUsd : undefined;
  const next = reported !== undefined
    ? { ...current, reported: current.reported + reported, hasReported: true }
    : { ...current, input: current.input + usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0), output: current.output + usage.outputTokens };
  return [...spend.filter((item) => item.model !== model), next];
}

export function agentCost(spend: readonly ModelSpend[], estimate: EstimateCostFn): AgentCost | undefined {
  let usd = 0, known = false, estimated = false, partial = false;
  for (const item of spend) {
    if (item.hasReported) { usd += item.reported; known = true; }
    if (!item.input && !item.output) continue;
    const price = estimate(item.model, item.input, item.output);
    if (!price.known) { partial = true; continue; }
    usd += price.totalCost; known = true; estimated = true;
  }
  return known ? { usd, estimated, partial } : undefined;
}
