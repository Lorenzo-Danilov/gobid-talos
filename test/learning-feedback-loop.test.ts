import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  runLearningFeedbackLoop,
} from "../src/gobidgroup/context-feedback-loop.js";
import {
  TunerBaselineStore,
  mergeObservation,
  initialBaseline,
  type BaselineObservation,
} from "../src/gobidgroup/tuner-baseline-store.js";
import { DEFAULT_CONFIG } from "../src/gobidgroup/context-autotuner.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "learn-loop-"));
}


test("runLearningFeedbackLoop: gira sul compiler reale e non rompe su sessione vuota", () => {
  const dir = tmp();
  const { loop, compiled, baseline } = runLearningFeedbackLoop(
    { sessionDir: dir, scopeId: "s1", userText: "migliora architettura memory os" },
    { dir, storeId: "s1", scope: "proj" },
  );

  assert.ok(typeof compiled.pack === "string");
  assert.ok(loop.bestScore >= loop.initialScore, "best non e' mai sotto l'iniziale");
  assert.equal(baseline.scope, "proj");
  assert.ok(baseline.observations >= 1);
  assert.ok(existsSync(join(dir, "s1.tuner.json")), "il file baseline esiste");
});

test("runLearningFeedbackLoop: dry-run (persist=false) non scrive il file", () => {
  const dir = tmp();
  const { baseline } = runLearningFeedbackLoop(
    { sessionDir: dir, scopeId: "s1", userText: "ciao" },
    { dir, storeId: "s1", scope: "proj", persist: false },
  );
  assert.equal(baseline.observations, 0, "in dry-run la baseline resta iniziale");
  assert.equal(existsSync(join(dir, "s1.tuner.json")), false, "nessun file scritto");
});

test("runLearningFeedbackLoop: il secondo turno riparte dalla baseline appresa", () => {
  const dir = tmp();
  runLearningFeedbackLoop(
    { sessionDir: dir, scopeId: "s1", userText: "turno uno" },
    { dir, storeId: "s1", scope: "proj" },
  );
  const after1 = TunerBaselineStore.open(dir, "s1").get("proj");

  runLearningFeedbackLoop(
    { sessionDir: dir, scopeId: "s1", userText: "turno due" },
    { dir, storeId: "s1", scope: "proj" },
  );
  const after2 = TunerBaselineStore.open(dir, "s1").get("proj");

  assert.ok(after2.observations > after1.observations, "le osservazioni si accumulano fra turni");
});


test("apprendimento cumulativo: la baseline converge verso la config buona", () => {
  const good: BaselineObservation = {
    config: { weights: { ...DEFAULT_CONFIG.weights, relevance: 1.9 }, thresholds: DEFAULT_CONFIG.thresholds },
    score: 80,
    initialScore: 40,
  };
  let b = initialBaseline("proj", { now: "2026-01-01T00:00:00.000Z" });
  const before = b.config.weights.relevance;

  for (let i = 0; i < 3; i++) {
    b = mergeObservation(b, good, { now: "2026-01-01T00:00:00.000Z" });
  }
  assert.ok(b.config.weights.relevance > before, "la baseline si muove verso la config buona");
  assert.ok(b.config.weights.relevance <= good.config.weights.relevance + 1e-9);
  assert.equal(b.observations, 3);
});

test("monotonia morbida: un'osservazione peggiore non sposta la config appresa", () => {
  let b = initialBaseline("proj", { now: "2026-01-01T00:00:00.000Z" });
  b = mergeObservation(
    b,
    { config: { weights: { ...DEFAULT_CONFIG.weights, relevance: 1.9 }, thresholds: DEFAULT_CONFIG.thresholds }, score: 80, initialScore: 40 },
    { now: "2026-01-01T00:00:00.000Z" },
  );
  const learned = b.config.weights.relevance;

  b = mergeObservation(
    b,
    { config: { weights: { ...DEFAULT_CONFIG.weights, relevance: 0.6 }, thresholds: DEFAULT_CONFIG.thresholds }, score: 30 },
    { now: "2026-01-01T00:00:00.000Z" },
  );
  assert.equal(b.config.weights.relevance, learned, "config invariata su peggioramento");
  assert.equal(b.lastScore, 30, "ma il lastScore registra l'andamento");
});
