import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runFeedbackLoop,
  formatLoopResult,
  type CompileWithConfig,
} from "../src/gobidgroup/context-feedback-loop.js";
import {
  qualityScore,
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

function makeImprovingCompile(): CompileWithConfig {
  return (config: TuneConfig): ContextMetrics => {
    const extraConflict = Math.max(0, config.weights.conflictRisk - DEFAULT_CONFIG.weights.conflictRisk);
    const stale = Math.max(0, 0.5 - extraConflict * 1.2);
    const extraRel = Math.max(0, config.weights.relevance - DEFAULT_CONFIG.weights.relevance);
    const utility = 3 + extraRel * 30;
    return metrics({ staleMemoryRate: round(stale), contextUtility: round(utility) });
  };
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}


test("loop: migliora la qualita' rispetto alla partenza e converge", () => {
  const compile = makeImprovingCompile();
  const result = runFeedbackLoop(compile, { maxRounds: 12 });

  assert.ok(result.improved, "il punteggio migliore deve battere quello iniziale");
  assert.ok(result.bestScore > result.initialScore, `${result.bestScore} > ${result.initialScore}`);
  assert.ok(result.converged, "l'anello deve convergere");
  assert.ok(result.trajectory.length >= 2);
});

test("loop: la bestConfig produce metriche almeno buone quanto il best score", () => {
  const compile = makeImprovingCompile();
  const result = runFeedbackLoop(compile, { maxRounds: 12 });
  const best = qualityScore(compile(result.bestConfig), DEFAULT_TARGETS);
  assert.equal(best, result.bestScore);
});


test("loop: deterministico (stessa compile -> stesso esito)", () => {
  const a = runFeedbackLoop(makeImprovingCompile(), { maxRounds: 12 });
  const b = runFeedbackLoop(makeImprovingCompile(), { maxRounds: 12 });
  assert.deepEqual(a.bestConfig, b.bestConfig);
  assert.equal(a.bestScore, b.bestScore);
  assert.equal(a.rounds, b.rounds);
});


test("loop: bestScore e' il massimo della traiettoria (mai regredire)", () => {
  const compile = makeImprovingCompile();
  const result = runFeedbackLoop(compile, { maxRounds: 12 });
  const maxSeen = Math.max(...result.trajectory.map((s) => s.score));
  assert.equal(result.bestScore, maxSeen);
});


test("loop: contesto gia' a target -> nessuna correzione, non regredisce", () => {
  const compile: CompileWithConfig = () => metrics();
  const result = runFeedbackLoop(compile, { maxRounds: 8 });
  assert.equal(result.converged, true);
  assert.equal(result.improved, false);
  assert.deepEqual(result.bestConfig, DEFAULT_CONFIG);
});


test("loop: rispetta maxRounds come tetto duro", () => {
  const compile: CompileWithConfig = () => metrics({ staleMemoryRate: 0.9, contextUtility: 1 });
  const result = runFeedbackLoop(compile, { maxRounds: 3, minGain: 0 });
  assert.ok(result.trajectory.length <= 4, "non supera maxRounds (+1 stato finale)");
});


test("formatLoopResult: blocco Danilov leggibile", () => {
  const result = runFeedbackLoop(makeImprovingCompile(), { maxRounds: 12 });
  const text = formatLoopResult(result);
  assert.match(text, /\[CONTEXT_FEEDBACK_LOOP\]/);
  assert.match(text, /@qualita/);
});
