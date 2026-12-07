import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildPatchPlanBlock,
  createPatchPlan,
  isPatchPlanValid,
  parsePatchPlan,
  patchPlanSummary,
  patchPlanToJSON,
  patchPlanVerification,
  updatePatchPlan,
  validatePatchPlan,
  type PatchPlanDraft,
} from "../src/gobidgroup/patch-plan.js";
import { GobidGroupPatchPlanStore } from "../src/gobidgroup/patch-plan-store.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

const draft: PatchPlanDraft = {
  taskRef: "master/T03",
  goal: "rendere idempotente il retry del client http",
  files: [
    { path: "src/net/client.ts", kind: "modify", reason: "aggiungere chiave di idempotenza" },
    { path: "src/net/retry.ts", kind: "create" },
  ],
  contracts: [
    { name: "HttpClient.request", impact: "changes", note: "nuovo parametro opzionale" },
    { name: "RetryPolicy", impact: "uses" },
  ],
  risks: [
    { text: "doppio invio su rete instabile", severity: "high", mitigation: "chiave idempotenza" },
  ],
  tests: [
    { id: "T1", text: "bun test net/client", status: "pending" },
    { id: "T2", text: "bun test net/retry", status: "pending" },
  ],
};


test("createPatchPlan normalizza, applica default e genera id", () => {
  const p = createPatchPlan(draft, { now: "2024-01-01T00:00:00.000Z" });
  assert.equal(p.version, 1);
  assert.equal(p.id, "P1");
  assert.equal(p.taskRef, "master/T03");
  assert.equal(p.status, "draft");
  assert.equal(p.files.length, 2);
  assert.equal(p.files[0]!.kind, "modify");
  assert.equal(p.contracts[0]!.id, "C1");
  assert.equal(p.contracts[0]!.impact, "changes");
  assert.equal(p.risks[0]!.severity, "high");
  assert.equal(p.tests[0]!.status, "pending");
  assert.equal(p.createdAt, p.updatedAt);
});

test("normalizzazione scarta voci senza campo chiave e applica default sui valori errati", () => {
  const p = createPatchPlan({
    goal: "x",
    files: [{ path: "" } as never, { path: "a.ts", kind: "boom" as never }],
    contracts: [{ name: "" } as never, { name: "API", impact: "nope" as never }],
    risks: [{ text: "" } as never, { text: "r", severity: "huge" as never }],
    tests: [{ text: "t", status: "weird" as never }],
  });
  assert.equal(p.files.length, 1);
  assert.equal(p.files[0]!.kind, "modify");
  assert.equal(p.contracts.length, 1);
  assert.equal(p.contracts[0]!.impact, "uses");
  assert.equal(p.risks.length, 1);
  assert.equal(p.risks[0]!.severity, "medium");
  assert.equal(p.tests[0]!.status, "pending");
});

test("validatePatchPlan rileva goal mancante, nessun file e id duplicati", () => {
  const ok = createPatchPlan(draft);
  assert.deepEqual(validatePatchPlan(ok), []);
  assert.equal(isPatchPlanValid(ok), true);

  const bad = createPatchPlan({ goal: "", files: [] });
  const issues = validatePatchPlan(bad);
  assert.ok(issues.some((i) => i.field === "goal"));
  assert.ok(issues.some((i) => i.field === "files"));

  const dup = createPatchPlan({
    goal: "g",
    files: [{ path: "a" }],
    tests: [{ id: "T1", text: "a" }, { id: "T1", text: "b" }],
  });
  assert.ok(validatePatchPlan(dup).some((i) => i.field === "tests.T1"));
});

test("updatePatchPlan e' immutabile e rinfresca updatedAt", () => {
  const p = createPatchPlan(draft, { now: "2024-01-01T00:00:00.000Z" });
  const up = updatePatchPlan(p, { status: "approved" }, { now: "2024-01-02T00:00:00.000Z" });
  assert.equal(p.status, "draft", "originale invariato");
  assert.equal(up.status, "approved");
  assert.notEqual(up.updatedAt, p.updatedAt);
});


test("toJSON/parse round-trip conserva il piano", () => {
  const p = createPatchPlan(draft, { now: "2024-01-01T00:00:00.000Z" });
  const back = parsePatchPlan(patchPlanToJSON(p));
  assert.ok(back);
  assert.deepEqual(back, p);
});

test("parsePatchPlan non lancia su input non valido", () => {
  assert.equal(parsePatchPlan("non e' json"), null);
  assert.equal(parsePatchPlan("{ rotto"), null);
});

test("summary e verification riflettono lo stato dei test", () => {
  const p = createPatchPlan(draft);
  const sum = patchPlanSummary(p);
  assert.equal(sum.files, 2);
  assert.equal(sum.breakingContracts, 0);
  assert.equal(sum.highRisks, 1);
  assert.equal(sum.tests, 2);

  const ver0 = patchPlanVerification(p);
  assert.equal(ver0.verified, false);
  assert.equal(ver0.testsPassed, 0);

  const allPassed = updatePatchPlan(p, {
    tests: p.tests.map((t) => ({ ...t, status: "passed" as const })),
  });
  const ver1 = patchPlanVerification(allPassed);
  assert.equal(ver1.verified, true);
  assert.equal(ver1.ratio, 1);
});

test("buildPatchPlanBlock produce notazione Danilov con goal, file e verifica", () => {
  const p = createPatchPlan(draft);
  const block = buildPatchPlanBlock(p);
  assert.match(block, /GOBIDGROUP_PATCH_PLAN P1/);
  assert.match(block, /idempotente/);
  assert.match(block, /client\.ts/);
  assert.match(block, /verificato=false/);
  assert.equal(buildPatchPlanBlock(createPatchPlan({ goal: "", files: [] })), "");
});


test("create persiste su file e genera id progressivi", () => {
  const dir = tmp("talos-pp-");
  try {
    const store = GobidGroupPatchPlanStore.open(dir, "sess");
    const a = store.create(draft);
    const b = store.create({ goal: "altra patch", files: [{ path: "x.ts" }] });
    assert.equal(a.id, "P1");
    assert.equal(b.id, "P2");
    assert.ok(existsSync(join(dir, "sess.patches.json")));

    const re = GobidGroupPatchPlanStore.open(dir, "sess");
    assert.equal(re.all().length, 2);
    assert.equal(re.get("P1")!.goal, draft.goal);
    assert.equal(re.nextId(), "P3");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lifecycle: draft -> approved -> applied -> verified (solo con test passati)", () => {
  const dir = tmp("talos-pp-life-");
  try {
    const store = GobidGroupPatchPlanStore.open(dir, "sess");
    const p = store.create(draft);

    assert.equal(store.approve(p.id)!.status, "approved");
    assert.equal(store.markApplied(p.id)!.status, "applied");

    assert.equal(store.markVerified(p.id)!.status, "applied");

    store.recordTest(p.id, "T1", "passed");
    store.recordTest(p.id, "T2", "passed");
    assert.equal(store.markVerified(p.id)!.status, "verified");

    assert.equal(store.list("verified").length, 1);
    assert.equal(store.list("draft").length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recordTest aggiunge un test sconosciuto e abandon scarta il piano", () => {
  const dir = tmp("talos-pp-test-");
  try {
    const store = GobidGroupPatchPlanStore.open(dir, "sess");
    const p = store.create({ goal: "g", files: [{ path: "a.ts" }] });
    assert.equal(p.tests.length, 0);
    const up = store.recordTest(p.id, "T9", "failed", "bun test a")!;
    assert.equal(up.tests.length, 1);
    assert.equal(up.tests[0]!.status, "failed");

    assert.equal(store.abandon(p.id)!.status, "abandoned");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("eventi sul MemoryStore (dominio patches) sono indicizzati e richiamabili via recall", () => {
  const dir = tmp("talos-pp-recall-");
  try {
    const store = GobidGroupPatchPlanStore.open(dir, "sess");
    store.create(draft);
    store.create({ goal: "rifattorizzare parser markdown", files: [{ path: "src/md.ts" }] });

    const mem = MemoryStore.open(dir, "sess");
    const patchEvents = mem.query({ domain: "patches" });
    assert.ok(patchEvents.length >= 2);

    const hits = store.recall("idempotente retry http");
    assert.ok(hits.length >= 1);
    assert.equal(hits[0]!.id, "P1");

    const md = store.recall("markdown parser");
    assert.ok(md.some((p) => p.goal.includes("markdown")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("update e remove sono coerenti; update di id inesistente e' no-op", () => {
  const dir = tmp("talos-pp-upd-");
  try {
    const store = GobidGroupPatchPlanStore.open(dir, "sess");
    const p = store.create(draft);
    assert.equal(store.update("PX", { goal: "nope" }), undefined);
    const up = store.update(p.id, { goal: "nuovo obiettivo" })!;
    assert.equal(up.goal, "nuovo obiettivo");
    assert.equal(store.remove(p.id), true);
    assert.equal(store.get(p.id), undefined);
    assert.equal(store.remove(p.id), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
