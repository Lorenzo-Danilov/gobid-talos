import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { collectCandidates } from "../src/gobidgroup/candidate-collector.js";
import { buildMemoryPacket } from "../src/gobidgroup/memory-packet.js";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import { loadContextStoreSnapshot } from "../src/gobidgroup/context-snapshot.js";
import { loadContextPlan, projectPlanEvents } from "../src/gobidgroup/context-plan-events.js";

function fixture(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "talos-plan-history-"));
  try { run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
function seed(dir: string, scope = "current"): GobidGroupPlanStore {
  const plan = GobidGroupPlanStore.open(dir, scope);
  plan.setCastle("master", "Parser", ["Verificare parser"]);
  plan.mark("master", "T01", "running");
  plan.addEvidence("master", "T01", "Prova parser storica");
  plan.mark("master", "T01", "completed", "Prova parser finale");
  return plan;
}

test("plan history: real snapshot and Memory Packet contain current state, not historic task claims", () => fixture(dir => {
  seed(dir);
  const path = join(dir, "current.jsonl");
  const before = readFileSync(path, "utf8");
  const raw = MemoryStore.open(dir, "current").all();
  const historyId = raw.find(e => e.type === "plan.task.marked" && e.summary.startsWith("running"))!.id;
  const snapshot = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "current", sharedProjectMemory: false });
  assert.equal(snapshot.pool.find(c => c.id === historyId)?.status, "archived");
  assert.ok(!snapshot.retrieve("running parser", 40).some(r => r.candidate.id === historyId));
  for (const capsuleMarket of [false, true]) {
    const compiled = compileContext({ sessionDir: dir, scopeId: "current", userText: "parser", snapshot,
      totalTokens: 20000, thresholds: { high: 0, mid: 0 }, capsuleMarket, nextAction: "Verificare piano" });
    assert.match(compiled.pack, /completed/);
    assert.doesNotMatch(compiled.pack, /status=(?:running|pending)|running:|\[pending\]/);
    assert.ok(compiled.report.cleaned.some(c => c.id === "master/T01" && c.body.includes("Prova parser finale")));
    assert.ok(compiled.report.ok);
  }
  const packet = buildMemoryPacket({ sessionDir: dir, scopeId: "current" });
  assert.match(packet, /status=completed/);
  assert.doesNotMatch(packet, /running:|pending|plan.task.evidence/);
  assert.equal(readFileSync(path, "utf8"), before);
  assert.ok(MemoryStore.open(dir, "current").all().find(e => e.id === historyId)?.body.includes("status=running"));
}));

test("plan history: reopening, replacement and clearing never revive old state", () => fixture(dir => {
  const plan = seed(dir);
  const input = { sessionDir: dir, scopeId: "current", sharedProjectMemory: false };
  const completed = loadContextStoreSnapshot(input);
  plan.mark("master", "T01", "running");
  const reopened = loadContextStoreSnapshot(input);
  assert.notEqual(completed, reopened);
  assert.equal(reopened.pool.find(c => c.id === "master/T01")?.summary, "[running] Verificare parser");
  assert.doesNotMatch(reopened.packet(20000), /completed:|status=completed/);
  plan.setCastle("master", "Nuovo piano", ["Altro task"]);
  assert.doesNotMatch(buildMemoryPacket(input), /Verificare parser/);
  assert.ok(collectCandidates({ ...input, projectScopes: [] }).filter(c => c.status === "active").every(c => !c.summary.includes("Verificare parser")));
  plan.clear();
  assert.doesNotMatch(buildMemoryPacket(input), /Verificare parser|Altro task/);
  assert.equal(collectCandidates({ ...input, projectScopes: [] }).filter(c => c.domain === "plan" && c.status === "active").length, 1);
}));

test("plan history: cross-session and shared plan scopes use their own authoritative state", () => fixture(dir => {
  const old = seed(dir, "old");
  old.mark("master", "T01", "running");
  seed(dir, "current");
  for (const projectScopes of [undefined, ["old"]]) {
    const pool = collectCandidates({ sessionDir: dir, scopeId: "current", ...(projectScopes ? { projectScopes } : {}) });
    assert.equal(pool.find(c => c.id === "master/T01")?.summary, "[completed] Verificare parser");
    assert.equal(pool.find(c => c.id === "old::master/T01")?.summary, "[running] Verificare parser");
    assert.ok(pool.filter(c => c.domain === "plan" && /^old::E/.test(c.id)).every(c => c.status === "archived"));
  }
  const shared = collectCandidates({ sessionDir: dir, scopeId: "child", planScopeId: "old", projectScopes: ["old"] });
  assert.equal(shared.filter(c => c.id.endsWith("master/T01")).length, 1);
  assert.equal(shared.find(c => c.id === "master/T01")?.scopeId, "old");
  assert.match(buildMemoryPacket({ sessionDir: dir, scopeId: "child", planScopeId: "old", projectScopes: [] }), /status=running/);
  assert.doesNotMatch(buildMemoryPacket({ sessionDir: dir, scopeId: "current", projectScopes: ["old"] }), /summary="(?:running|completed):/);
}));

test("plan history: missing or corrupt snapshot preserves recoverable, explicitly historical events", () => fixture(dir => {
  seed(dir);
  const file = join(dir, "current.castle.json");
  for (const corrupt of [true, false]) {
    if (corrupt) writeFileSync(file, "{ invalid json", "utf8"); else rmSync(file);
    assert.equal(loadContextPlan(dir, "current"), null);
    const pool = collectCandidates({ sessionDir: dir, scopeId: "current", projectScopes: [] });
    const history = pool.filter(c => c.domain === "plan");
    assert.ok(history.length >= 4);
    assert.ok(history.every(c => c.status === "active" && c.summary.startsWith("[cronologia; stato corrente non verificato]")));
    assert.match(buildMemoryPacket({ sessionDir: dir, scopeId: "current" }), /cronologia; stato corrente non verificato/);
  }
}));

test("plan history: only known state events are projected, with no mutation or loss of notes", () => fixture(dir => {
  const plan = seed(dir);
  plan.addNote("master", "T01", "Scelta importante");
  const store = MemoryStore.open(dir, "current");
  store.append({ domain: "plan", type: "external.observation", subject: "master/T01", summary: "External evidence" });
  const events = store.all();
  const before = JSON.stringify(events);
  const projected = projectPlanEvents(events, plan.castles());
  assert.equal(JSON.stringify(events), before);
  assert.equal(projected.length, events.length);
  assert.equal(projected.at(-1), events.at(-1));
  assert.ok(collectCandidates({ sessionDir: dir, scopeId: "current", projectScopes: [] }).some(c => c.kind === "note" && c.summary === "Scelta importante" && c.status === "active"));
}));
