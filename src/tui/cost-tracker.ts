import type { CostEstimate } from "../providers/model-registry.js";
export type { CostEstimate };

export interface TurnUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly costUsd?: number;
}

export function promptTokens(usage: TurnUsage): number {
  return usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
}

export function formatTokenCount(value: number): string {
  const rounded = Math.max(0, Math.round(Number.isFinite(value) ? value : 0));
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export type EstimateCostFn = (
  modelId: string,
  inputTokens: number,
  outputTokens: number,
) => CostEstimate;

export interface ModelUsage {
  readonly modelId: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly cost: number;
  readonly priced: boolean;
  readonly turns: number;
}

export interface CostSnapshot {
  readonly totalCost: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalCacheReadTokens: number;
  readonly totalCacheWriteTokens: number;
  readonly totalPromptTokens: number;
  readonly totalProviderTokens: number;
  readonly totalTurns: number;
  readonly current?: ModelUsage;
  readonly perModel: readonly ModelUsage[];
  readonly anyPriced: boolean;
}

function emptyModel(modelId: string): ModelUsage {
  return {
    modelId,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cost: 0,
    priced: false,
    turns: 0,
  };
}

export class CostTracker {
  private readonly byModel = new Map<string, ModelUsage>();
  private readonly estimate: EstimateCostFn;

  constructor(estimate: EstimateCostFn) {
    this.estimate = estimate;
  }

  readonly price: EstimateCostFn = (modelId, inputTokens, outputTokens) => {
    try { return this.estimate(modelId, inputTokens, outputTokens); }
    catch { return { inputCost: 0, outputCost: 0, totalCost: 0, known: false }; }
  };

  record(modelId: string, usage: TurnUsage, subscription = false): void {
    const prev = this.byModel.get(modelId) ?? emptyModel(modelId);
    const cacheRead = usage.cacheReadTokens ?? 0;
    const cacheWrite = usage.cacheWriteTokens ?? 0;
    const billedInput = usage.inputTokens + cacheRead + cacheWrite;
    let est: CostEstimate;
    try {
      est = this.estimate(modelId, billedInput, usage.outputTokens);
    } catch {
      est = { inputCost: 0, outputCost: 0, totalCost: 0, known: false };
    }
    if (subscription) est = { inputCost: 0, outputCost: 0, totalCost: 0, known: false };
    else if (usage.costUsd !== undefined && Number.isFinite(usage.costUsd) && usage.costUsd >= 0) {
      est = { inputCost: 0, outputCost: 0, totalCost: usage.costUsd, known: true };
    }
    this.byModel.set(modelId, {
      modelId,
      inputTokens: prev.inputTokens + usage.inputTokens,
      outputTokens: prev.outputTokens + usage.outputTokens,
      cacheReadTokens: prev.cacheReadTokens + cacheRead,
      cacheWriteTokens: prev.cacheWriteTokens + cacheWrite,
      cost: prev.cost + (est.known ? est.totalCost : 0),
      priced: prev.priced || est.known,
      turns: prev.turns + 1,
    });
  }

  snapshot(currentModel?: string): CostSnapshot {
    const perModel = [...this.byModel.values()].sort((a, b) => b.cost - a.cost);
    let totalCost = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCacheReadTokens = 0;
    let totalCacheWriteTokens = 0;
    let totalTurns = 0;
    let anyPriced = false;
    for (const m of perModel) {
      totalCost += m.cost;
      totalInputTokens += m.inputTokens;
      totalOutputTokens += m.outputTokens;
      totalCacheReadTokens += m.cacheReadTokens;
      totalCacheWriteTokens += m.cacheWriteTokens;
      totalTurns += m.turns;
      anyPriced = anyPriced || m.priced;
    }
    const current = currentModel ? this.byModel.get(currentModel) : undefined;
    const totalPromptTokens = totalInputTokens + totalCacheReadTokens + totalCacheWriteTokens;
    return {
      totalCost,
      totalInputTokens,
      totalOutputTokens,
      totalCacheReadTokens,
      totalCacheWriteTokens,
      totalPromptTokens,
      totalProviderTokens: totalPromptTokens + totalOutputTokens,
      totalTurns,
      current,
      perModel,
      anyPriced,
    };
  }

  reset(): void {
    this.byModel.clear();
  }

  isEmpty(): boolean {
    return this.byModel.size === 0;
  }
}

export function formatCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}
