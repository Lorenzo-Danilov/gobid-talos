import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore, type MemoryDomain } from "../src/gobidgroup/memory-store.js";
import { clearMemorySearchViews, openScopeRecall, searchScopeMemories, warmScopeMemories } from "../src/gobidgroup/memory-search-view.js";
import { sessionLogFile } from "../src/core/session-log.js";

const WORDS = ["session", "cache", "memoria", "plan", "task", "sidebar", "vault", "refresh", "index", "città", "il", "x"];
const QUERIES = ["session cache", "plan task", "memoria città", "", "vault refresh index", "assente", "il"];
const DOMAINS: readonly MemoryDomain[] = ["plan", "notes", "code", "vision"];

function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function expectSameRecall(dir: string, scope: string): void {
  const store = MemoryStore.open(dir, scope);
  const recall = openScopeRecall(dir, scope);
  assert.equal(recall.count(), store.count());
  for (const query of QUERIES) {
    for (const limit of [1, 5, 40]) {
      for (const domain of DOMAINS) {
        assert.deepEqual(recall.search(query, domain, limit), store.search(query, { domain, limit }), `${query}/${domain}/${limit}`);
      }
      assert.deepEqual(recall.search(query, undefined, limit), store.search(query, { limit }), `${query}/*/${limit}`);
    }
  }
  for (const domains of [[], ["plan", "notes"], ["code"]] as const) {
    const docs = recall.recent(domains);
    const events = recall.load(docs.map((doc) => doc.doc));
    const expected = domains.length ? domains.flatMap((domain) => [...store.query({ domain })]) : [...store.all()];
    assert.deepEqual(events, expected, domains.join(","));
    assert.deepEqual(docs.map((doc) => [doc.id, doc.createdAt]), expected.map((event) => [event.id, event.createdAt]));
  }
}

test("recall scope view: domain search, recent events and counts equal a full MemoryStore across appends and rewrites", () => {
  clearMemorySearchViews();
  const dir = mkdtempSync(join(tmpdir(), "talos-recallscope-"));
  try {
    const random = prng(5);
    const phrase = (size: number) => Array.from({ length: size }, () => WORDS[Math.floor(random() * WORDS.length)]).join(" ");
    writeFileSync(join(dir, "s-rc.memory.events.jsonl"), [
      JSON.stringify({ id: "E1", type: "legacy", domain: "notes", subject: "session", summary: "cache legacy", createdAt: 5 }),
      "{rotta",
      JSON.stringify({ id: "E7", domain: "plan", subject: "plan legacy", createdAt: 5 }),
    ].join("\n") + "\n");
    const writer = MemoryStore.open(dir, "s-rc");
    const write = (count: number) => writer.appendMany(Array.from({ length: count }, (_, i) => ({
      type: "note", domain: DOMAINS[Math.floor(random() * DOMAINS.length)]!, subject: phrase(2), summary: phrase(4),
      body: phrase(8), terms: phrase(2).split(" "), createdAt: Math.floor(random() * 50) + (i % 3),
    })));
    write(150);
    appendFileSync(sessionLogFile(dir, "s-rc"), '{"type":"memory","data":{"id":"e1","subject":"duplicato"}}\n');
    expectSameRecall(dir, "s-rc");
    write(25);
    expectSameRecall(dir, "s-rc");
    searchScopeMemories(dir, "s-rc", "session", 5);
    write(10);
    expectSameRecall(dir, "s-rc");
    clearMemorySearchViews();
    openScopeRecall(dir, "s-rc").search("plan", "plan", 5);
    while (!warmScopeMemories(dir, "s-rc", 7)) { }
    write(5);
    expectSameRecall(dir, "s-rc");
    writeFileSync(sessionLogFile(dir, "s-rc"), '{"type":"memory","data":{"id":"N1","domain":"plan","subject":"session plan"}}\n');
    expectSameRecall(dir, "s-rc");
  } finally {
    clearMemorySearchViews();
    rmSync(dir, { recursive: true, force: true });
  }
});
