import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeContextRegret,
  formatContextRegret,
  DEFAULT_REGRET_WEIGHTS,
} from "../src/gobidgroup/context-regret.js";
import type { ContextScore, ContextScoreFactors } from "../src/gobidgroup/context-candidate.js";
import { normalizeCandidate } from "../src/gobidgroup/context-candidate.js";
import type { ContextMetrics } from "../src/gobidgroup/context-metrics.js";
import type { LintReport } from "../src/gobidgroup/context-lint.js";

function factors(over: Partial<ContextScoreFactors> = {}): ContextScoreFactors {
  return {
    relevance: over.relevance ?? 0.5,
    dependency: over.dependency ?? 0,
    trust: over.trust ?? 0.6,
    freshness: over.freshness ?? 0.5,
    novelty: over.novelty ?? 1,
    conflictRisk: over.conflictRisk ?? 0,
    tokenCost: over.tokenCost ?? 0.1,
  };
}

function score(id: string, tier: ContextScore["tier"], s: number, f: Partial<ContextScoreFactors> = {}): ContextScore {
  return {
    candidate: normalizeCandidate({ id, kind: "event" }),
    score: s,
    factors: factors(f),
    tier,
  };
}

function metrics(over: Partial<ContextMetrics> = {}): ContextMetrics {
  return {
    contextUtility: over.contextUtility ?? 10,
    staleMemoryRate: over.staleMemoryRate ?? 0,
    evidenceCoverage: over.evidenceCoverage ?? 0.5,
    decisionConsistency: over.decisionConsistency ?? true,
    counts: over.counts ?? { total: 5, high: 2, mid: 2, low: 1, stale: 0, packTokens: 400 },
  };
}

const lintOk: LintReport = { findings: [], cleaned: [], ok: true };

test("computeContextRegret: contesto pulito ha regret basso", () => {
  const scored = [score("a", "high", 2), score("b", "mid", 1)];
  const r = computeContextRegret({ scored, report: lintOk, metrics: metrics() });
  assert.ok(r.regret < 0.6, `regret atteso basso, era ${r.regret}`);
});

test("computeContextRegret: molte prove escluse alza missed_evidence", () => {
  const scored = [
    score("a", "high", 3),
    score("excl1", "low", 5),
    score("excl2", "low", 5),
  ];
  const r = computeContextRegret({ scored, report: lintOk, metrics: metrics() });
  assert.ok(r.components.missedRelevantEvidence > 0.4);
});

test("computeContextRegret: stale rate si propaga in stale_leaks", () => {
  const scored = [score("a", "high", 2)];
  const r = computeContextRegret({ scored, report: lintOk, metrics: metrics({ staleMemoryRate: 0.5 }) });
  assert.equal(r.components.staleLeaks, 0.5);
});

test("computeContextRegret: novelty bassa -> duplicate_tokens alto", () => {
  const scored = [score("a", "high", 2, { novelty: 0.1 }), score("b", "mid", 1, { novelty: 0.1 })];
  const r = computeContextRegret({ scored, report: lintOk, metrics: metrics() });
  assert.ok(r.components.duplicateTokens > 0.5);
});

test("computeContextRegret: findings di lint -> wrong_layout", () => {
  const report: LintReport = {
    findings: [
      { code: "stale", severity: "warn", message: "x" },
      { code: "conflict", severity: "warn", message: "y" },
    ],
    cleaned: [],
    ok: true,
  };
  const scored = [score("a", "high", 2)];
  const r = computeContextRegret({ scored, report, metrics: metrics() });
  assert.ok(r.components.wrongLayoutPenalty > 0);
});

test("computeContextRegret: recall pianificato non usato -> penalita'", () => {
  const scored = [score("a", "high", 2)];
  const r = computeContextRegret({ scored, report: lintOk, metrics: metrics(), recallPlannedButUnused: true });
  assert.equal(r.components.unnecessaryRecallCost, 1);
});

test("computeContextRegret: deterministico e pesi default coerenti", () => {
  const scored = [score("a", "high", 2)];
  const r1 = computeContextRegret({ scored, report: lintOk, metrics: metrics() });
  const r2 = computeContextRegret({ scored, report: lintOk, metrics: metrics(), weights: DEFAULT_REGRET_WEIGHTS });
  assert.deepEqual(r1, r2);
});

test("formatContextRegret: blocco Danilov", () => {
  const r = computeContextRegret({ scored: [score("a", "high", 2)], report: lintOk, metrics: metrics() });
  const out = formatContextRegret(r);
  assert.ok(out.startsWith("[CONTEXT_REGRET]"));
});
