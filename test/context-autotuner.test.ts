import { test } from "node:test";
import assert from "node:assert/strict";
import {
  diagnose,
  applyAdjustments,
  autotuneStep,
  qualityScore,
  hasConverged,
  formatAdjustments,
  DEFAULT_CONFIG,
  DEFAULT_TARGETS,
  type TuneConfig,
} from "../src/gobidgroup/context-autotuner.js";
import type { ContextMetrics } from "../src/gobidgroup/context-metrics.js";

function metrics(over: Partial<ContextMetrics> = {}): ContextMetrics {
  return {
    contextUtility: 10,
    staleMemoryRate: 0,
    evidenceCoverage: 0.5,
    decisionConsistency: true,
    counts: { total: 10, high: 4, mid: 4, low: 2, stale: 0, packTokens: 800 },
    ...over,
  };
}


test("diagnose: metriche dentro target -> nessuna correzione", () => {
  const adj = diagnose(metrics(), DEFAULT_TARGETS);
  assert.equal(adj.length, 0);
});

test("diagnose: stale alto -> alza conflictRisk", () => {
  const adj = diagnose(metrics({ staleMemoryRate: 0.5 }), DEFAULT_TARGETS);
  const c = adj.find((a) => a.lever === "conflictRisk");
  assert.ok(c, "deve correggere conflictRisk");
  assert.ok(c!.delta > 0, "delta positivo");
});

test("diagnose: decision inconsistente -> alza conflictRisk", () => {
  const adj = diagnose(metrics({ decisionConsistency: false }), DEFAULT_TARGETS);
  assert.ok(adj.some((a) => a.lever === "conflictRisk" && a.delta > 0));
});

test("diagnose: utility bassa -> alza relevance, abbassa tokenCost", () => {
  const adj = diagnose(metrics({ contextUtility: 2 }), DEFAULT_TARGETS);
  assert.ok(adj.some((a) => a.lever === "relevance" && a.delta > 0));
  assert.ok(adj.some((a) => a.lever === "tokenCost" && a.delta < 0));
});

test("diagnose: coverage bassa -> abbassa soglia high", () => {
  const adj = diagnose(metrics({ evidenceCoverage: 0.1 }), DEFAULT_TARGETS);
  assert.ok(adj.some((a) => a.lever === "thresholdHigh" && a.delta < 0));
});

test("diagnose: coverage alta + utility bassa -> alza soglia high", () => {
  const adj = diagnose(metrics({ evidenceCoverage: 0.95, contextUtility: 2 }), DEFAULT_TARGETS);
  assert.ok(adj.some((a) => a.lever === "thresholdHigh" && a.delta > 0));
});

test("diagnose: deterministico (stesso input -> stesso output)", () => {
  const m = metrics({ staleMemoryRate: 0.4, contextUtility: 3 });
  assert.deepEqual(diagnose(m, DEFAULT_TARGETS), diagnose(m, DEFAULT_TARGETS));
});


test("applyAdjustments: somma i delta sulla stessa leva", () => {
  const next = applyAdjustments(DEFAULT_CONFIG, [
    { lever: "conflictRisk", delta: 0.1, reason: "a" },
    { lever: "conflictRisk", delta: 0.1, reason: "b" },
  ]);
  assert.ok(next.weights.conflictRisk > DEFAULT_CONFIG.weights.conflictRisk);
});

test("applyAdjustments: clampa i pesi nel range sano", () => {
  const huge = applyAdjustments(DEFAULT_CONFIG, [
    { lever: "conflictRisk", delta: 999, reason: "overflow" },
  ]);
  assert.ok(huge.weights.conflictRisk <= 2.5, "rispetta il bound superiore");

  const tiny = applyAdjustments(DEFAULT_CONFIG, [
    { lever: "tokenCost", delta: -999, reason: "underflow" },
  ]);
  assert.ok(tiny.weights.tokenCost >= 0.05, "rispetta il bound inferiore");
});

test("applyAdjustments: mid resta sotto high (invariante di tier)", () => {
  const next = applyAdjustments(
    { weights: DEFAULT_CONFIG.weights, thresholds: { high: 0.7, mid: 0.85 } },
    [{ lever: "thresholdHigh", delta: -0.05, reason: "x" }],
  );
  assert.ok(next.thresholds.mid < next.thresholds.high);
});

test("applyAdjustments: nessuna correzione -> config invariata", () => {
  const next = applyAdjustments(DEFAULT_CONFIG, []);
  assert.deepEqual(next, DEFAULT_CONFIG);
});


test("qualityScore: contesto ideale ~ alto, contesto pessimo ~ basso", () => {
  const good = qualityScore(
    metrics({ contextUtility: 12, staleMemoryRate: 0, evidenceCoverage: 0.5, decisionConsistency: true }),
  );
  const bad = qualityScore(
    metrics({ contextUtility: 1, staleMemoryRate: 0.6, evidenceCoverage: 0.05, decisionConsistency: false }),
  );
  assert.ok(good > bad, `good ${good} > bad ${bad}`);
  assert.ok(good >= 0 && good <= 100);
  assert.ok(bad >= 0 && bad <= 100);
});

test("qualityScore: meno stale -> punteggio maggiore (a parita' del resto)", () => {
  const clean = qualityScore(metrics({ staleMemoryRate: 0 }));
  const dirty = qualityScore(metrics({ staleMemoryRate: 0.3 }));
  assert.ok(clean > dirty);
});

test("qualityScore: copertura in banda batte copertura fuori banda", () => {
  const inBand = qualityScore(metrics({ evidenceCoverage: 0.5 }));
  const outBand = qualityScore(metrics({ evidenceCoverage: 0.99 }));
  assert.ok(inBand > outBand);
});


test("autotuneStep: ritorna config + correzioni coerenti", () => {
  const step = autotuneStep(DEFAULT_CONFIG, metrics({ staleMemoryRate: 0.5 }));
  assert.ok(step.adjustments.length > 0);
  assert.ok(step.config.weights.conflictRisk > DEFAULT_CONFIG.weights.conflictRisk);
});

test("hasConverged: nessuna correzione = convergenza", () => {
  assert.equal(hasConverged([], 10), true);
});

test("hasConverged: guadagno sotto minDelta = convergenza", () => {
  assert.equal(hasConverged([{ lever: "relevance", delta: 0.1, reason: "x" }], 0.4, 1), true);
});

test("formatAdjustments: vuoto e non vuoto", () => {
  assert.match(formatAdjustments([]), /nessuna correzione/);
  assert.match(
    formatAdjustments([{ lever: "relevance", delta: 0.1, reason: "utility bassa" }]),
    /@tune\[relevance\]/,
  );
});
