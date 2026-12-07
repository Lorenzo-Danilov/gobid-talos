import type { ContextScore } from "./context-candidate.js";
import type { ContextMetrics } from "./context-metrics.js";
import type { LintReport } from "./context-lint.js";

export interface RegretComponents {
  readonly missedRelevantEvidence: number;
  readonly staleLeaks: number;
  readonly duplicateTokens: number;
  readonly wrongLayoutPenalty: number;
  readonly unnecessaryRecallCost: number;
}

export interface ContextRegret {
  readonly regret: number;
  readonly components: RegretComponents;
}

export interface RegretWeights {
  readonly missedRelevantEvidence: number;
  readonly staleLeaks: number;
  readonly duplicateTokens: number;
  readonly wrongLayoutPenalty: number;
  readonly unnecessaryRecallCost: number;
}

export const DEFAULT_REGRET_WEIGHTS: RegretWeights = {
  missedRelevantEvidence: 1.0,
  staleLeaks: 1.0,
  duplicateTokens: 0.5,
  wrongLayoutPenalty: 0.4,
  unnecessaryRecallCost: 0.3,
};

export interface RegretInput {
  readonly scored: readonly ContextScore[];
  readonly report: LintReport;
  readonly metrics: ContextMetrics;
  readonly includedIds?: ReadonlySet<string>;
  readonly recallPlannedButUnused?: boolean;
  readonly weights?: RegretWeights;
}

export function computeContextRegret(input: RegretInput): ContextRegret {
  const weights = input.weights ?? DEFAULT_REGRET_WEIGHTS;
  const scored = input.scored;

  const highValue = scored.filter((s) => s.tier === "high");
  const included = input.includedIds
    ? scored.filter((score) => input.includedIds?.has(score.candidate.id))
    : scored.filter((s) => s.tier !== "low");
  const totalPositive = scored.reduce((acc, s) => acc + Math.max(0, s.score), 0) || 1;
  const includedPositive = included.reduce((acc, s) => acc + Math.max(0, s.score), 0);
  const missedRelevantEvidence = clamp01(1 - includedPositive / totalPositive);

  const staleLeaks = clamp01(input.metrics.staleMemoryRate);

  const avgNovelty =
    included.length > 0
      ? included.reduce((acc, s) => acc + s.factors.novelty, 0) / included.length
      : 1;
  const duplicateTokens = clamp01(1 - avgNovelty);

  const findings = input.report.findings?.length ?? 0;
  const wrongLayoutPenalty = clamp01(findings / 5);

  const unnecessaryRecallCost = input.recallPlannedButUnused ? 1 : 0;

  const components: RegretComponents = {
    missedRelevantEvidence,
    staleLeaks,
    duplicateTokens,
    wrongLayoutPenalty,
    unnecessaryRecallCost,
  };

  const regret = round(
    weights.missedRelevantEvidence * components.missedRelevantEvidence +
      weights.staleLeaks * components.staleLeaks +
      weights.duplicateTokens * components.duplicateTokens +
      weights.wrongLayoutPenalty * components.wrongLayoutPenalty +
      weights.unnecessaryRecallCost * components.unnecessaryRecallCost,
  );

  return { regret, components };
}

export function formatContextRegret(r: ContextRegret): string {
  const c = r.components;
  return [
    "[CONTEXT_REGRET]",
    `@regret[totale]: ${r.regret}`,
    `@comp[missed_evidence]: ${round(c.missedRelevantEvidence)}`,
    `@comp[stale_leaks]: ${round(c.staleLeaks)}`,
    `@comp[duplicate_tokens]: ${round(c.duplicateTokens)}`,
    `@comp[wrong_layout]: ${round(c.wrongLayoutPenalty)}`,
    `@comp[unnecessary_recall]: ${round(c.unnecessaryRecallCost)}`,
    "OUTPUT: regret basso = il prompt si avvicina al migliore osservato; usa il delta per aggiornare baseline/Pareto.",
  ].join("\n");
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
