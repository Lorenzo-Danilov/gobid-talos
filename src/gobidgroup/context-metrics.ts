import type { ContextScore } from "./context-candidate.js";
import { estimateTokens } from "./budget-allocator.js";
import type { LintReport } from "./context-lint.js";

export interface ContextMetrics {
  readonly contextUtility: number;
  readonly staleMemoryRate: number;
  readonly evidenceCoverage: number;
  readonly decisionConsistency: boolean;
  readonly counts: {
    readonly total: number;
    readonly high: number;
    readonly mid: number;
    readonly low: number;
    readonly stale: number;
    readonly packTokens: number;
  };
}

export interface MetricsInput {
  readonly scored: readonly ContextScore[];
  readonly pack: string;
  readonly report: LintReport;
  readonly includedIds?: ReadonlySet<string>;
  readonly evidenceIds?: ReadonlySet<string>;
}

export function computeContextMetrics(input: MetricsInput): ContextMetrics {
  const scored = input.scored;
  const total = scored.length;
  const admitted = input.includedIds
    ? scored.filter((score) => input.includedIds?.has(score.candidate.id))
    : scored.filter((score) => score.tier !== "low");
  const high = admitted.filter((s) => s.tier === "high").length;
  const mid = admitted.filter((s) => s.tier === "mid").length;
  const low = Math.max(0, total - high - mid);
  const useful = high + mid;

  const packTokens = estimateTokens(input.pack);
  const contextUtility = packTokens ? round((useful / packTokens) * 1000) : 0;

  const included = admitted;
  const stale = included.filter((s) => s.candidate.status !== "active" || s.candidate.supersededBy).length;
  const staleMemoryRate = included.length ? round(stale / included.length) : 0;

  const evidenceCount = input.evidenceIds
    ? admitted.filter((score) => input.evidenceIds?.has(score.candidate.id)).length
    : high;
  const evidenceCoverage = admitted.length ? round(evidenceCount / admitted.length) : 0;

  const decisionConsistency = !included.some(
    (s) => s.candidate.kind === "decision" && (s.candidate.status !== "active" || s.candidate.supersededBy),
  );

  return {
    contextUtility,
    staleMemoryRate,
    evidenceCoverage,
    decisionConsistency,
    counts: { total, high, mid, low, stale, packTokens },
  };
}

export function formatContextMetrics(m: ContextMetrics): string {
  return [
    "[CONTEXT_METRICS]",
    `@metrica[context_utility]: ${m.contextUtility} utili/1k_token`,
    `@metrica[stale_memory_rate]: ${m.staleMemoryRate}`,
    `@metrica[evidence_coverage]: ${m.evidenceCoverage}`,
    `@metrica[decision_consistency]: ${m.decisionConsistency}`,
    `@counts: total=${m.counts.total}, high=${m.counts.high}, mid=${m.counts.mid}, low=${m.counts.low}, stale=${m.counts.stale}, pack_tokens=${m.counts.packTokens}`,
  ].join("\n");
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
