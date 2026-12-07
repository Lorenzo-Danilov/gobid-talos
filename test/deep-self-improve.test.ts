import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runDeepSelfImprove } from "../src/gobidgroup/context-feedback-loop.js";
import { TunerBaselineStore } from "../src/gobidgroup/tuner-baseline-store.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "deep-self-improve-"));
}


test("runDeepSelfImprove: gira sul compiler reale, produce classifica e pack", async () => {
  const dir = tmp();
  const { ranking, compiled, baseline } = await runDeepSelfImprove(
    { sessionDir: dir, scopeId: "s1", userText: "migliora l'architettura del context memory os" },
    { dir, storeId: "s1", scope: "proj", seed: 1 },
  );

  assert.ok(ranking.evaluated > 1, "valuta piu' pattern");
  assert.ok(ranking.best.score >= ranking.greedyScore, "best >= greedy (dominanza)");
  assert.ok(ranking.deepGain >= 0, "deepGain non negativo");
  assert.ok(typeof compiled.pack === "string");
  assert.equal(baseline.scope, "proj");
  assert.ok(baseline.observations >= 1, "baseline osservata");
  assert.ok(existsSync(join(dir, "s1.tuner.json")), "baseline persistita");
});

test("runDeepSelfImprove: deterministico a parita' di seed", async () => {
  const dir1 = tmp();
  const dir2 = tmp();
  const a = await runDeepSelfImprove(
    { sessionDir: dir1, scopeId: "s1", userText: "stesso input" },
    { dir: dir1, storeId: "s1", scope: "proj", seed: 42 },
  );
  const b = await runDeepSelfImprove(
    { sessionDir: dir2, scopeId: "s1", userText: "stesso input" },
    { dir: dir2, storeId: "s1", scope: "proj", seed: 42 },
  );
  assert.deepEqual(
    a.ranking.ranked.map((e) => [e.id, e.score, e.delta]),
    b.ranking.ranked.map((e) => [e.id, e.score, e.delta]),
  );
});

test("runDeepSelfImprove: dry-run non persiste", async () => {
  const dir = tmp();
  const { baseline } = await runDeepSelfImprove(
    { sessionDir: dir, scopeId: "s1", userText: "ciao" },
    { dir, storeId: "s1", scope: "proj", seed: 1, persist: false },
  );
  assert.equal(baseline.observations, 0);
  assert.equal(existsSync(join(dir, "s1.tuner.json")), false);
});

test("runDeepSelfImprove: il secondo turno riparte dall'architettura appresa", async () => {
  const dir = tmp();
  await runDeepSelfImprove(
    { sessionDir: dir, scopeId: "s1", userText: "turno uno" },
    { dir, storeId: "s1", scope: "proj", seed: 1 },
  );
  const after1 = TunerBaselineStore.open(dir, "s1").get("proj");
  await runDeepSelfImprove(
    { sessionDir: dir, scopeId: "s1", userText: "turno due" },
    { dir, storeId: "s1", scope: "proj", seed: 1 },
  );
  const after2 = TunerBaselineStore.open(dir, "s1").get("proj");
  assert.ok(after2.observations > after1.observations, "apprendimento cumulativo cross-turno");
  assert.ok(after2.bestScore >= after1.bestScore, "monotonia: non degrada");
});
