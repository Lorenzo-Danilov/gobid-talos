import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { collectCandidates } from "../src/gobidgroup/candidate-collector.js";
import { buildMemoryPacket } from "../src/gobidgroup/memory-packet.js";
import { loadContextStoreSnapshot } from "../src/gobidgroup/context-snapshot.js";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import { projectPlanEvents } from "../src/gobidgroup/context-plan-events.js";

function fixture(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "talos-after-"));
  try { run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
function seed(dir: string): GobidGroupPlanStore {
  const plan = GobidGroupPlanStore.open(dir, "current");
  plan.setCastle("release", "Release", ["Verificare release"]);
  plan.setAfter("release", "obsolete_build");
  plan.setAfter("release", "current_security");
  return plan;
}

test("after projection: authoritative dependency replaces history in packet and compiled context", () => fixture(dir => {
  seed(dir);
  const path = join(dir, "current.jsonl");
  const before = readFileSync(path, "utf8");
  const input = { sessionDir: dir, scopeId: "current", sharedProjectMemory: false };
  const snapshot = loadContextStoreSnapshot(input);
  const ids = MemoryStore.open(dir, "current").all().filter(e => e.type === "plan.after.set").map(e => e.id);
  assert.equal(ids.length, 2);
  assert.ok(ids.every(id => snapshot.pool.find(c => c.id === id)?.status === "archived"));
  const current = snapshot.pool.find(c => c.id === "release/@after")!;
  assert.equal(current.dependency, true);
  assert.deepEqual(current.links, ["current_security"]);
  assert.match(snapshot.packet(20000), /after="current_security"/);
  assert.doesNotMatch(snapshot.packet(20000), /obsolete_build/);
  for (const capsuleMarket of [false, true]) {
    const compiled = compileContext({ ...input, snapshot, userText: "continua", totalTokens: 20000, capsuleMarket });
    assert.match(compiled.pack, /current_security/);
    assert.doesNotMatch(compiled.pack, /obsolete_build/);
  }
  assert.equal(readFileSync(path, "utf8"), before);
}));

test("after projection: cross-scope and shared plans preserve one current dependency", () => fixture(dir => {
  seed(dir);
  const input = { sessionDir: dir, scopeId: "child", projectScopes: ["current"] };
  assert.match(buildMemoryPacket(input), /after="current_security"/);
  assert.doesNotMatch(buildMemoryPacket(input), /obsolete_build/);
  const pool = collectCandidates(input);
  assert.deepEqual(pool.find(c => c.id === "current::release/@after")?.links, ["current::current_security"]);
  const shared = collectCandidates({ ...input, planScopeId: "current" });
  assert.equal(shared.filter(c => c.id.endsWith("release/@after")).length, 1);
  assert.equal(shared.find(c => c.id === "release/@after")?.scopeId, "current");
}));

test("after projection: unset, replacement and clear remove stale dependencies; fallback remains historical", () => fixture(dir => {
  const plan = seed(dir);
  plan.setAfter("release", "");
  assert.ok(!collectCandidates({ sessionDir: dir, scopeId: "current" }).some(c => c.id.endsWith("/@after")));
  assert.doesNotMatch(buildMemoryPacket({ sessionDir: dir, scopeId: "current" }), /obsolete_build|current_security/);
  plan.setAfter("release", "replacement_old");
  plan.setCastle("release", "Replacement", ["New task"]);
  assert.doesNotMatch(buildMemoryPacket({ sessionDir: dir, scopeId: "current" }), /replacement_old/);
  plan.setAfter("release", "fallback_dep");
  const path = join(dir, "current.castle.json");
  for (const corrupt of [true, false]) {
    if (corrupt) writeFileSync(path, "{broken", "utf8"); else rmSync(path);
    const packet = buildMemoryPacket({ sessionDir: dir, scopeId: "current" });
    assert.match(packet, /cronologia; stato corrente non verificato/);
    assert.match(packet, /fallback_dep/);
  }
  const store = MemoryStore.open(dir, "current");
  store.append({ type: "plan.cleared", domain: "plan", subject: "kingdom", summary: "clear" });
  const before = JSON.stringify(store.all());
  const projected = projectPlanEvents(store.all(), null);
  assert.ok(projected.filter(e => e.type === "plan.after.set").every(e => e.payload["status"] === "archived"));
  assert.equal(projected.at(-1)?.type, "plan.cleared");
  assert.equal(JSON.stringify(store.all()), before);
}));
