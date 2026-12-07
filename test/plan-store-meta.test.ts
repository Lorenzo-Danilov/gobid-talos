import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GobidGroupPlanStore, parseTaskTokens } from "../src/gobidgroup/plan-store.js";

function freshStore(): GobidGroupPlanStore {
  const dir = mkdtempSync(join(tmpdir(), "talos-plan-"));
  return GobidGroupPlanStore.open(dir, "sess-" + Math.floor(performance.now()));
}

test("parseTaskTokens: estrae @skill, @file, @w, @compact e pulisce il titolo", () => {
  const m = parseTaskTokens("estrai PDF @skill:pdf-ocr,plugin:foo @file:src/a.ts,b.json @w:3 @compact");
  assert.equal(m.title, "estrai PDF");
  assert.deepEqual(m.skills, ["pdf-ocr", "plugin:foo"]);
  assert.deepEqual(m.files, ["src/a.ts", "b.json"]);
  assert.equal(m.weight, 3);
  assert.equal(m.compact, true);
});

test("parseTaskTokens: senza token lascia il titolo intatto", () => {
  const m = parseTaskTokens("scrivi i test");
  assert.equal(m.title, "scrivi i test");
  assert.deepEqual(m.skills, []);
  assert.equal(m.weight, undefined);
  assert.equal(m.compact, false);
});

test("plan-store: setCastle persiste i metadati inline delle stanze", () => {
  const store = freshStore();
  const castle = store.setCastle("master", "Demo", ["fai X @skill:a @w:2", "fai Y @compact"]);
  assert.equal(castle.tasks[0]?.title, "fai X");
  assert.deepEqual(castle.tasks[0]?.skills, ["a"]);
  assert.equal(castle.tasks[0]?.weight, 2);
  assert.equal(castle.tasks[1]?.compact, true);
});

test("plan-store: @after a livello castello", () => {
  const store = freshStore();
  const c = store.setCastle("api", "API", ["T1"], "storage");
  assert.equal(c.after, "storage");
});

test("plan-store: addNote su stanza e castello", () => {
  const store = freshStore();
  store.setCastle("master", "Demo", ["fai X"]);
  assert.equal(store.addNote("master", "T01", "analisi: ok"), true);
  assert.equal(store.addNote("master", null, "nota castello"), true);
  assert.equal(store.addNote("master", "T99", "inesistente"), false);
  const c = store.castle("master");
  assert.deepEqual(c?.tasks[0]?.notes, ["analisi: ok"]);
  assert.deepEqual(c?.notes, ["nota castello"]);
});

test("plan-store: bindSkills deduplica e accetta stanza/castello", () => {
  const store = freshStore();
  store.setCastle("master", "Demo", ["fai X"]);
  assert.equal(store.bindSkills("master", "T01", ["pdf", "pdf", "ocr"]), true);
  assert.deepEqual(store.castle("master")?.tasks[0]?.skills, ["pdf", "ocr"]);
  assert.equal(store.bindSkills("master", null, ["audit"]), true);
  assert.deepEqual(store.castle("master")?.skills, ["audit"]);
});

test("plan-store: setRoomTokens attribuisce i token alla stanza", () => {
  const store = freshStore();
  store.setCastle("master", "Demo", ["fai X", "fai Y"]);
  store.setRoomTokens("master", "T01", 3200);
  store.setRoomTokens("master", "1", 5100);
  const c = store.castle("master");
  assert.equal(c?.tasks[0]?.tokens, 3200);
  assert.equal(c?.tasks[1]?.tokens, 5100);
});

test("plan-store: addTasks appende stanze senza resettare le fatte ed estende il target", () => {
  const store = freshStore();
  store.setCastle("master", "Demo", ["A", "B"]);
  store.mark("master", "T01", "completed");
  const added = store.addTasks("master", ["C @skill:x", "D"]);
  assert.equal(added.length, 2);
  const c = store.castle("master");
  assert.equal(c?.tasks.length, 4);
  assert.equal(c?.tasks[0]?.status, "completed");
  assert.equal(c?.tasks[2]?.id, "T03");
  assert.equal(c?.tasks[2]?.bit, 2);
  assert.deepEqual(c?.tasks[2]?.skills, ["x"]);
  assert.equal(c?.maskTarget, "0x000f");
});

test("plan-store: setRoomMetrics scrive token e durata", () => {
  const store = freshStore();
  store.setCastle("master", "Demo", ["A"]);
  store.setRoomMetrics("master", "T01", { tokens: 1200, ms: 8000 });
  const t = store.castle("master")?.tasks[0];
  assert.equal(t?.tokens, 1200);
  assert.equal(t?.ms, 8000);
});

test("plan-store: i metadati sopravvivono alla riapertura (persistenza)", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-plan-"));
  const a = GobidGroupPlanStore.open(dir, "s1");
  a.setCastle("master", "Demo", ["fai X @skill:a"], undefined);
  a.addNote("master", "T01", "n1");
  a.setRoomTokens("master", "T01", 999);
  const b = GobidGroupPlanStore.open(dir, "s1");
  const t = b.castle("master")?.tasks[0];
  assert.deepEqual(t?.skills, ["a"]);
  assert.deepEqual(t?.notes, ["n1"]);
  assert.equal(t?.tokens, 999);
});
