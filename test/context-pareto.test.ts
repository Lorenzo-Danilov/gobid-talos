import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildParetoFront,
  toParetoMetrics,
  modeFit,
  formatParetoFront,
  PATTERN_MODES,
} from "../src/gobidgroup/context-pareto.js";
import type { EvaluatedPattern } from "../src/gobidgroup/context-pattern-explorer.js";
import type { ContextMetrics } from "../src/gobidgroup/context-metrics.js";
import { DEFAULT_CONFIG } from "../src/gobidgroup/context-autotuner.js";

function metrics(over: Partial<ContextMetrics> = {}): ContextMetrics {
  return {
    contextUtility: over.contextUtility ?? 10,
    staleMemoryRate: over.staleMemoryRate ?? 0,
    evidenceCoverage: over.evidenceCoverage ?? 0.5,
    decisionConsistency: over.decisionConsistency ?? true,
    counts: over.counts ?? { total: 10, high: 4, mid: 4, low: 2, stale: 0, packTokens: 800 },
  };
}

function pat(id: string, m: ContextMetrics, score: number): EvaluatedPattern {
  return {
    id,
    family: "preset",
    label: id,
    config: DEFAULT_CONFIG,
    metrics: m,
    score,
    delta: 0,
    improves: false,
  };
}

test("toParetoMetrics: tutte le metriche in [0,1]", () => {
  const m = toParetoMetrics(metrics(), 80, 4000);
  for (const v of Object.values(m)) {
    assert.ok(v >= 0 && v <= 1, `metrica fuori range: ${v}`);
  }
});

test("modeFit: fast premia token economy", () => {
  const lean = toParetoMetrics(metrics({ counts: { total: 3, high: 1, mid: 1, low: 1, stale: 0, packTokens: 100 } }), 70, 4000);
  const fat = toParetoMetrics(metrics({ counts: { total: 30, high: 10, mid: 10, low: 10, stale: 0, packTokens: 3800 } }), 70, 4000);
  assert.ok(modeFit(lean, "fast") > modeFit(fat, "fast"));
});

test("buildParetoFront: marca i dominati e tiene la frontiera", () => {
  const strong = pat("strong", metrics({ contextUtility: 18, evidenceCoverage: 0.6, staleMemoryRate: 0 }), 95);
  const weak = pat("weak", metrics({ contextUtility: 2, evidenceCoverage: 0.1, staleMemoryRate: 0.5 }), 20);
  const front = buildParetoFront([strong, weak], { tokenBudget: 4000 });
  const weakP = front.patterns.find((p) => p.id === "weak")!;
  assert.equal(weakP.dominated, true);
  assert.ok(weakP.dominatedBy.includes("strong"));
  assert.ok(front.frontier.some((p) => p.id === "strong"));
});

test("buildParetoFront: bestByMode ha una voce per ogni modalita'", () => {
  const a = pat("a", metrics({ evidenceCoverage: 0.9 }), 80);
  const b = pat("b", metrics({ counts: { total: 2, high: 1, mid: 1, low: 0, stale: 0, packTokens: 50 } }), 70);
  const front = buildParetoFront([a, b], {});
  for (const mode of PATTERN_MODES) {
    assert.ok(front.bestByMode[mode], `manca best per ${mode}`);
  }
  assert.equal(front.bestByMode.deep, "a");
});

test("buildParetoFront: deterministico", () => {
  const a = pat("a", metrics(), 80);
  const b = pat("b", metrics({ evidenceCoverage: 0.7 }), 75);
  const f1 = buildParetoFront([a, b], {});
  const f2 = buildParetoFront([b, a], {});
  assert.deepEqual(f1.bestByMode, f2.bestByMode);
  assert.deepEqual(f1.frontier.map((p) => p.id), f2.frontier.map((p) => p.id));
});

test("formatParetoFront: blocco Danilov", () => {
  const front = buildParetoFront([pat("a", metrics(), 80)], {});
  const out = formatParetoFront(front);
  assert.ok(out.startsWith("[CONTEXT_PARETO]"));
  assert.ok(out.includes("@mode["));
});
