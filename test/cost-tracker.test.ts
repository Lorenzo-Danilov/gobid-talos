import { test } from "node:test";
import assert from "node:assert/strict";
import { CostTracker, formatCost, formatTokenCount, type CostEstimate, type EstimateCostFn } from "../src/tui/cost-tracker.js";
import { createCostTracker } from "../src/tui/cost-binding.js";
import { buildStatusLine } from "../src/tui/status-line.js";
import type { TuiTheme } from "../src/tui/branding.js";

const plain: TuiTheme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

const fakeEstimate: EstimateCostFn = (id, inTok, outTok): CostEstimate => {
  if (id === "free") return { inputCost: 0, outputCost: 0, totalCost: 0, known: false };
  const inputPriceM = id === "pro" ? 15 : 3;
  const outputPriceM = id === "pro" ? 75 : 15;
  const inputCost = (inTok / 1_000_000) * inputPriceM;
  const outputCost = (outTok / 1_000_000) * outputPriceM;
  return { inputCost, outputCost, totalCost: inputCost + outputCost, known: true };
};

test("cost-tracker: accumula costo e token per modello", () => {
  const t = new CostTracker(fakeEstimate);
  t.record("cheap", { inputTokens: 1_000_000, outputTokens: 1_000_000 });
  const snap = t.snapshot("cheap");
  assert.equal(snap.totalCost, 18);
  assert.equal(snap.totalInputTokens, 1_000_000);
  assert.equal(snap.totalOutputTokens, 1_000_000);
  assert.equal(snap.anyPriced, true);
  assert.equal(snap.current?.modelId, "cheap");
  assert.equal(snap.current?.turns, 1);
});

test("cost-tracker: somma turni multipli e include token cache nel costo input", () => {
  const t = new CostTracker(fakeEstimate);
  t.record("cheap", { inputTokens: 500_000, outputTokens: 0 });
  t.record("cheap", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 500_000 });
  const snap = t.snapshot("cheap");
  assert.equal(snap.totalCost, 3);
  assert.equal(snap.current?.turns, 2);
  assert.equal(snap.current?.cacheReadTokens, 500_000);
  assert.equal(snap.totalPromptTokens, 1_000_000);
  assert.equal(snap.totalCacheReadTokens, 500_000);
  assert.equal(snap.totalProviderTokens, 1_000_000);
  assert.equal(snap.totalTurns, 2);
});

test("cost-tracker: piu' modelli, ordinati per costo decrescente", () => {
  const t = new CostTracker(fakeEstimate);
  t.record("cheap", { inputTokens: 1_000_000, outputTokens: 0 });
  t.record("pro", { inputTokens: 1_000_000, outputTokens: 0 });
  const snap = t.snapshot("cheap");
  assert.equal(snap.perModel.length, 2);
  assert.equal(snap.perModel[0]!.modelId, "pro");
  assert.equal(snap.totalCost, 18);
});

test("cost-tracker: modello senza pricing => known=false, solo token", () => {
  const t = new CostTracker(fakeEstimate);
  t.record("free", { inputTokens: 1000, outputTokens: 2000 });
  const snap = t.snapshot("free");
  assert.equal(snap.totalCost, 0);
  assert.equal(snap.anyPriced, false);
  assert.equal(snap.totalOutputTokens, 2000);
});

test("cost-tracker: reset e isEmpty", () => {
  const t = new CostTracker(fakeEstimate);
  assert.equal(t.isEmpty(), true);
  t.record("cheap", { inputTokens: 1, outputTokens: 1 });
  assert.equal(t.isEmpty(), false);
  t.reset();
  assert.equal(t.isEmpty(), true);
});

test("formatCost: scala i decimali col valore", () => {
  assert.equal(formatCost(0), "$0");
  assert.equal(formatCost(-1), "$0");
  assert.equal(formatCost(0.0005), "$0.0005");
  assert.equal(formatCost(0.25), "$0.250");
  assert.equal(formatCost(12.3456), "$12.35");
});

test("formatTokenCount: mostra il conteggio esatto senza arrotondare a k", () => {
  assert.equal(formatTokenCount(2_143), "2.143");
  assert.equal(formatTokenCount(1_000_000), "1.000.000");
});

test("status-line: segmento cost mostra il totale quando c'e' pricing", () => {
  const t = new CostTracker(fakeEstimate);
  t.record("cheap", { inputTokens: 1_000_000, outputTokens: 1_000_000 });
  const line = buildStatusLine({
    model: "cheap", cwd: "/a/b", regno: null, cost: t.snapshot("cheap"), width: 200,
  }, plain, { order: ["model", "cost", "usage"] });
  assert.match(line, /\$ 18\.00/);
  assert.match(line, /Token nuovi 1\.000\.000/);
  assert.match(line, /out 1\.000\.000/);
});

test("status-line: non conta la cache una seconda volta come input nuovo", () => {
  const t = new CostTracker(fakeEstimate);
  t.record("cheap", { inputTokens: 2, outputTokens: 122, cacheReadTokens: 11_113 });
  const line = buildStatusLine({
    model: "cheap", cwd: "/a/b", regno: null, cost: t.snapshot("cheap"), width: 200,
  }, plain, { order: ["usage"] });
  assert.match(line, /Token nuovi 2/);
  assert.match(line, /cache 11\.113/);
  assert.match(line, /out 122/);
  assert.doesNotMatch(line, /nuovo 11\.115/);
});

test("status-line: segmento cost mostra il costo del modello corrente con piu' modelli", () => {
  const t = new CostTracker(fakeEstimate);
  t.record("cheap", { inputTokens: 1_000_000, outputTokens: 0 });
  t.record("pro", { inputTokens: 1_000_000, outputTokens: 0 });
  const line = buildStatusLine({
    model: "cheap", cwd: "/a/b", regno: null, cost: t.snapshot("cheap"), width: 200,
  }, plain, { order: ["cost"] });
  assert.match(line, /cur/);
});

test("status-line: segmento cost assente senza pricing", () => {
  const t = new CostTracker(fakeEstimate);
  t.record("free", { inputTokens: 1000, outputTokens: 1000 });
  const line = buildStatusLine({
    model: "free", cwd: "/a/b", regno: null, cost: t.snapshot("free"), width: 200,
  }, plain, { order: ["cost"] });
  assert.equal(line.includes("$"), false);
});

test("cost-binding: createCostTracker senza registry => stime sconosciute, nessun crash", async () => {
  const tracker = createCostTracker({}, async () => null);
  tracker.record("anything", { inputTokens: 1000, outputTokens: 1000 });
  const snap = tracker.snapshot("anything");
  assert.equal(snap.anyPriced, false);
  assert.equal(snap.totalInputTokens, 1000);
});

test("cost-binding: createCostTracker con loader custom applica il pricing", async () => {
  let resolveReady: () => void;
  const ready = new Promise<void>((r) => { resolveReady = r; });
  const tracker = createCostTracker({}, async () => {
    const reg = { estimateCost: fakeEstimate };
    queueMicrotask(() => resolveReady());
    return reg;
  }, (start) => start());
  await ready;
  await Promise.resolve();
  tracker.record("cheap", { inputTokens: 1_000_000, outputTokens: 0 });
  const snap = tracker.snapshot("cheap");
  assert.equal(snap.totalCost, 3);
  assert.equal(snap.anyPriced, true);
});
