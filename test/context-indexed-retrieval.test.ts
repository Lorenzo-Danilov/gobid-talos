import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeCandidate } from "../src/gobidgroup/context-candidate.js";
import { ContextSearchIndex } from "../src/gobidgroup/context-search-index.js";
import { retrieve } from "../src/gobidgroup/context-retriever.js";
import { loadContextStoreSnapshot, invalidateContextSnapshots } from "../src/gobidgroup/context-snapshot.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";

test("indexed retrieval preserves fuzzy, synonym, exact and graph rankings", () => {
  const pool = Array.from({ length: 140 }, (_, i) => normalizeCandidate({
    id: i % 3 ? "task/" + i : "E" + i, kind: "note",
    subject: "module-" + i,
    summary: ["token refresh contract", "contratti scaduti verifica", "autenticazione payload", "timeout proxy", "unrelated"][i % 5]!,
    body: i % 7 ? "prefixes checking checkpoint checks " + "proof ".repeat(i % 4) : "task/1 E6 (E9), but not XE3suffix",
    terms: i % 2 ? ["api", "E3"] : ["verify", "refresh"],
    links: i % 8 ? [] : ["task/1", "E6"],
    createdAt: 1000 + i, ...(i % 19 === 0 ? { status: "superseded" as const } : {}),
  }));
  const index = new ContextSearchIndex(pool);
  for (const query of ["contratti", "refesh api", "task/1", "verifica timeout", "proof", "prefix", "E3", "missing-long-word"]) {
    for (const expandLinks of [true, false]) {
      assert.deepEqual(retrieve(pool, { query, index, expandLinks }), retrieve(pool, { query, legacy: true, expandLinks }), query);
    }
  }
});

test("index revisions keep old snapshots immutable after edits, deletions and supersession", () => {
  const old = [normalizeCandidate({ id: "A", kind: "note", summary: "needle_old", body: "" })];
  const first = new ContextSearchIndex(old);
  const next = [normalizeCandidate({ id: "B", kind: "note", summary: "needle_new", body: "" })];
  const second = new ContextSearchIndex(next, first);
  assert.equal(retrieve(old, { query: "needle_old", index: first })[0]?.candidate.id, "A");
  assert.equal(retrieve(next, { query: "needle_new", index: second })[0]?.candidate.id, "B");
  assert.equal(retrieve(next, { query: "needle_old", index: second }).length, 0);
});

test("snapshot searches old exact facts before limiting and ignores unrelated stores", () => {
  invalidateContextSnapshots();
  const dir = mkdtempSync(join(tmpdir(), "talos-indexed-"));
  const events = Array.from({ length: 1500 }, (_, i) => ({
    id: "E" + i, type: "audit", domain: "system", subject: "",
    summary: i ? "generic note " + i : "needle_zebra_728",
    body: "", terms: [], links: [], payload: {}, createdAt: 1000 + i,
  }));
  writeFileSync(join(dir, "main.memory.events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const input = { sessionDir: dir, scopeId: "main", projectKey: "project" };
  const first = loadContextStoreSnapshot(input);
  assert.equal(first.retrieve("needle_zebra_728", 1)[0]?.candidate.id, "E0");
  writeFileSync(join(dir, "unrelated.memory.events.jsonl"), "\n");
  assert.equal(loadContextStoreSnapshot(input), first);
  const packet = first.packet(12000);
  MemoryStore.open(dir, "main").append({ type: "note.added", domain: "system", subject: "", summary: "LATEST FACT", payload: {} });
  const second = loadContextStoreSnapshot(input);
  assert.notEqual(first, second);
  assert.equal(first.packet(12000), packet);
  assert.match(second.packet(12000), /LATEST FACT/);
});
