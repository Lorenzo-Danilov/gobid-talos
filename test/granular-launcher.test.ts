import { test } from "node:test";
import assert from "node:assert/strict";
import {
  launchGranular, topoOrder, granularConcurrency, formatGranularReport,
  GraphError, type TaskUnit, type TaskRunner,
} from "../src/gobidgroup/granular-launcher.js";

const ac = (): AbortSignal => new AbortController().signal;

function trackingRunner(opts?: {
  fail?: ReadonlySet<string>;
  delayMs?: number;
  order?: string[];
  liveTracker?: { max: number; live: number };
}): TaskRunner {
  const fail = opts?.fail ?? new Set<string>();
  return async (unit) => {
    opts?.order?.push(unit.id);
    if (opts?.liveTracker) {
      opts.liveTracker.live += 1;
      opts.liveTracker.max = Math.max(opts.liveTracker.max, opts.liveTracker.live);
    }
    await new Promise((r) => setTimeout(r, opts?.delayMs ?? 5));
    if (opts?.liveTracker) opts.liveTracker.live -= 1;
    if (fail.has(unit.id)) throw new Error(`boom ${unit.id}`);
    return { summary: `done ${unit.id}` };
  };
}

test("topoOrder: ordine valido e rilevamento errori", () => {
  const units: TaskUnit[] = [
    { id: "a", goal: "" },
    { id: "b", goal: "", deps: ["a"] },
    { id: "c", goal: "", deps: ["a", "b"] },
  ];
  const order = topoOrder(units);
  assert.deepEqual(order, ["a", "b", "c"]);

  assert.throws(() => topoOrder([{ id: "x", goal: "", deps: ["nope"] }]), GraphError);
  assert.throws(() => topoOrder([{ id: "x", goal: "" }, { id: "x", goal: "" }]), GraphError);
  assert.throws(() => topoOrder([
    { id: "a", goal: "", deps: ["b"] },
    { id: "b", goal: "", deps: ["a"] },
  ]), GraphError);
});

test("launchGranular: tutte le unita' indipendenti completano", async () => {
  const units: TaskUnit[] = [
    { id: "a", goal: "" }, { id: "b", goal: "" }, { id: "c", goal: "" },
  ];
  const report = await launchGranular({ units, runner: trackingRunner(), signal: ac(), concurrency: 2 });
  assert.equal(report.ok, true);
  assert.equal(report.done, 3);
  assert.equal(report.failed, 0);
  assert.equal(report.skipped, 0);
  assert.deepEqual(report.results.map((r) => r.id), ["a", "b", "c"]);
});

test("launchGranular: rispetta l'ordine delle dipendenze (DAG)", async () => {
  const order: string[] = [];
  const units: TaskUnit[] = [
    { id: "build", goal: "" },
    { id: "test", goal: "", deps: ["build"] },
    { id: "deploy", goal: "", deps: ["test"] },
  ];
  const report = await launchGranular({ units, runner: trackingRunner({ order }), signal: ac(), concurrency: 4 });
  assert.equal(report.ok, true);
  assert.deepEqual(order, ["build", "test", "deploy"]);
});

test("launchGranular: rispetta il limite di concorrenza", async () => {
  const live = { max: 0, live: 0 };
  const units: TaskUnit[] = Array.from({ length: 6 }, (_, i) => ({ id: `u${i}`, goal: "" }));
  await launchGranular({ units, runner: trackingRunner({ liveTracker: live, delayMs: 15 }), signal: ac(), concurrency: 2 });
  assert.ok(live.max <= 2, `max in volo ${live.max} > 2`);
  assert.ok(live.max >= 1);
});

test("launchGranular: fallimento isolato, skip a cascata dei discendenti", async () => {
  const units: TaskUnit[] = [
    { id: "a", goal: "" },
    { id: "b", goal: "", deps: ["a"] },
    { id: "c", goal: "", deps: ["b"] },
    { id: "d", goal: "" },
  ];
  const report = await launchGranular({
    units, runner: trackingRunner({ fail: new Set(["a"]) }), signal: ac(), concurrency: 4,
  });
  assert.equal(report.ok, false);
  const byId = new Map(report.results.map((r) => [r.id, r]));
  assert.equal(byId.get("a")!.status, "failed");
  assert.equal(byId.get("b")!.status, "skipped");
  assert.equal(byId.get("c")!.status, "skipped");
  assert.equal(byId.get("d")!.status, "done");
  assert.deepEqual(byId.get("b")!.blockedBy, ["a"]);
});

test("launchGranular: peso influenza l'ordine a parita' di prontezza", async () => {
  const order: string[] = [];
  const units: TaskUnit[] = [
    { id: "low", goal: "", weight: 1 },
    { id: "high", goal: "", weight: 10 },
  ];
  await launchGranular({ units, runner: trackingRunner({ order }), signal: ac(), concurrency: 1 });
  assert.equal(order[0], "high");
});

test("granularConcurrency: env override", () => {
  assert.equal(granularConcurrency({} as NodeJS.ProcessEnv), 4);
  assert.equal(granularConcurrency({ TALOS_GRANULAR_CONCURRENCY: "3" } as unknown as NodeJS.ProcessEnv), 3);
  assert.equal(granularConcurrency({ TALOS_GRANULAR_CONCURRENCY: "x" } as unknown as NodeJS.ProcessEnv), 4);
});

test("formatGranularReport: notazione Danilov", () => {
  const out = formatGranularReport({
    ok: false, done: 1, failed: 1, skipped: 1,
    results: [
      { id: "a", status: "done", summary: "x" },
      { id: "b", status: "failed", summary: "", error: "boom" },
      { id: "c", status: "skipped", summary: "", blockedBy: ["b"] },
    ],
  });
  assert.match(out, /\[GRANULAR_LAUNCH\]/);
  assert.match(out, /1 done · 1 failed · 1 skipped/);
  assert.match(out, /@unit\[b\]: ✗ failed · errore: boom/);
  assert.match(out, /bloccata da b/);
});

test("launchGranular: abort interrompe le unita' non ancora avviate", async () => {
  const controller = new AbortController();
  const units: TaskUnit[] = Array.from({ length: 4 }, (_, i) => ({ id: `u${i}`, goal: "" }));
  const p = launchGranular({ units, runner: trackingRunner({ delayMs: 30 }), signal: controller.signal, concurrency: 1 });
  setTimeout(() => controller.abort(), 10);
  const report = await p;
  assert.ok(report.done < 4);
});
