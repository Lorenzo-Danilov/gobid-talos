import { test } from "node:test";
import assert from "node:assert/strict";
import {
  exploreContextPatterns,
  buildPatterns,
  formatPatternRanking,
  patternRankingSummary,
} from "../src/gobidgroup/context-pattern-explorer.js";
import {
  qualityScore,
  runFeedbackLoopGreedy,
  DEFAULT_CONFIG,
  DEFAULT_TARGETS,
  type TuneConfig,
  type CompileMetrics,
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

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function makeMultiModalCompile(): CompileMetrics {
  return (config: TuneConfig): ContextMetrics => {
    const w = config.weights;
    const extraConflict = Math.max(0, w.conflictRisk - DEFAULT_CONFIG.weights.conflictRisk);
    const stale = Math.max(0, 0.4 - extraConflict * 0.5);
    const recencyBoost = Math.max(0, w.freshness - 0.7) + Math.max(0, w.novelty - 0.7);
    const utility = 4 + recencyBoost * 40;
    return metrics({ staleMemoryRate: round(stale), contextUtility: round(utility) });
  };
}


test("buildPatterns: include tutte le famiglie ed e' deterministico", () => {
  const compile = makeMultiModalCompile();
  const a = buildPatterns(compile, { seed: 1 });
  const b = buildPatterns(compile, { seed: 1 });
  assert.deepEqual(a, b, "stesso seed => stessi pattern (determinismo)");

  const families = new Set(a.map((p) => p.family));
  assert.ok(families.has("baseline"));
  assert.ok(families.has("greedy"));
  assert.ok(families.has("preset"));
  assert.ok(families.has("perturbation"));
  assert.ok(families.has("restart"));
});

test("buildPatterns: seed diversi => insiemi diversi di perturbazioni", () => {
  const compile = makeMultiModalCompile();
  const a = buildPatterns(compile, { seed: 1 });
  const b = buildPatterns(compile, { seed: 999 });
  const pa = JSON.stringify(a.filter((p) => p.family === "perturbation").map((p) => p.config));
  const pb = JSON.stringify(b.filter((p) => p.family === "perturbation").map((p) => p.config));
  assert.notEqual(pa, pb, "seed diverso => perturbazioni diverse");
});


test("explore: classifica ordinata per score decrescente", async () => {
  const compile = makeMultiModalCompile();
  const r = await exploreContextPatterns(compile, { seed: 1 });
  for (let i = 1; i < r.ranked.length; i++) {
    assert.ok(r.ranked[i - 1]!.score >= r.ranked[i]!.score, "classifica non crescente in score");
  }
  assert.equal(r.best, r.ranked[0], "best = primo della classifica");
});

test("explore: e' deterministico (stessa classifica a parita' di seed)", async () => {
  const compile = makeMultiModalCompile();
  const a = await exploreContextPatterns(compile, { seed: 7 });
  const b = await exploreContextPatterns(compile, { seed: 7 });
  assert.deepEqual(
    a.ranked.map((e) => [e.id, e.score, e.delta]),
    b.ranked.map((e) => [e.id, e.score, e.delta]),
  );
});

test("explore: il best non e' MAI peggiore del greedy (dominanza)", async () => {
  const compile = makeMultiModalCompile();
  const r = await exploreContextPatterns(compile, { seed: 3 });
  assert.ok(r.best.score >= r.greedyScore, "best >= greedy per costruzione (greedy incluso)");
  assert.ok(r.deepGain >= 0, "deepGain non negativo");
});

test("explore: su un mondo multi-modale l'esplorazione SUPERA il greedy", async () => {
  const compile = makeMultiModalCompile();
  const greedy = runFeedbackLoopGreedy(compile, { config: DEFAULT_CONFIG, targets: DEFAULT_TARGETS });
  const r = await exploreContextPatterns(compile, { seed: 1 });
  assert.ok(r.best.score > greedy.bestScore, `deep (${r.best.score}) deve battere greedy (${greedy.bestScore})`);
  assert.ok(r.deepGain > 0, "guadagno deep positivo su un mondo multi-modale");
});

test("explore: la lista migliorie contiene solo delta>0 ed e' ordinata", async () => {
  const compile = makeMultiModalCompile();
  const r = await exploreContextPatterns(compile, { seed: 1 });
  for (const imp of r.improvements) {
    assert.ok(imp.delta > 0, "ogni miglioria ha delta>0");
  }
  for (let i = 1; i < r.improvements.length; i++) {
    assert.ok(r.improvements[i - 1]!.score >= r.improvements[i]!.score);
  }
});

test("explore: baseline ha delta 0 e improves=false", async () => {
  const compile = makeMultiModalCompile();
  const r = await exploreContextPatterns(compile, { seed: 1 });
  const base = r.ranked.find((e) => e.id === "baseline");
  assert.ok(base);
  assert.equal(base!.delta, 0);
  assert.equal(base!.improves, false);
});


test("explore: supporta compile asincrona e valuta in parallelo", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const sync = makeMultiModalCompile();
  const asyncCompile = async (config: TuneConfig): Promise<ContextMetrics> => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((res) => setTimeout(res, 1));
    inFlight--;
    return sync(config);
  };
  const r = await exploreContextPatterns(asyncCompile, { seed: 1, compileSyncForGreedy: sync });
  assert.ok(r.evaluated > 1);
  assert.ok(maxInFlight > 1, "la valutazione deve sovrapporre piu' compile (parallelismo)");
});


test("formatPatternRanking: blocco Danilov con classifica e deep_gain", async () => {
  const compile = makeMultiModalCompile();
  const r = await exploreContextPatterns(compile, { seed: 1 });
  const out = formatPatternRanking(r);
  assert.match(out, /\[CONTEXT_PATTERN_EXPLORER\]/);
  assert.match(out, /@migliorie:/);
  assert.match(out, /@rank\[1\]/);
  assert.match(out, /deep_gain_su_greedy/);
  const sum = patternRankingSummary(r);
  assert.match(sum, /deep-explore:/);
});
