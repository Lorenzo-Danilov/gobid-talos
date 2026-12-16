import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore, type MemoryEvent } from "../src/gobidgroup/memory-store.js";
import { clearMemorySearchViews, searchScopeMemories } from "../src/gobidgroup/memory-search-view.js";
import {
  appendSessionRecords,
  clearSessionLogCache,
  configureSessionLogCache,
  countSessionRecords,
  readSessionRecords,
  readSessionRecordsFrom,
  sessionLogFile,
  SESSION_RECORD_TYPES,
} from "../src/core/session-log.js";

const STOP = new Set([
  "the", "and", "for", "this", "that", "with", "from", "into", "you", "are",
  "il", "lo", "la", "le", "gli", "un", "uno", "una", "di", "da", "in", "su",
  "al", "alla", "del", "della", "dei", "degli", "delle", "che", "con", "per",
]);
const tokenize = (s: string): string[] => (s.toLowerCase().match(/[a-z0-9_./-]{2,}/g) ?? []).filter((t) => !STOP.has(t));
const tokensForEvent = (e: MemoryEvent): string[] => tokenize(`${e.terms.join(" ")} ${e.subject} ${e.summary} ${e.body}`);

function referenceSearch(events: readonly MemoryEvent[], query: string, limit: number): [string, number][] {
  const qTokens = [...new Set(tokenize(query).filter(Boolean))];
  if (!qTokens.length) return events.slice(-limit).reverse().map((event) => [event.id, 0]);
  const n = events.length || 1;
  const df = new Map<string, number>();
  const docTokens = events.map((e) => {
    const toks = tokensForEvent(e);
    for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
    return toks;
  });
  return events.map((event, i) => {
    const tf = new Map<string, number>();
    for (const t of docTokens[i]!) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const q of qTokens) {
      const f = tf.get(q) ?? 0;
      if (!f) continue;
      score += (f / (f + 1.2)) * Math.log(1 + n / (df.get(q) ?? 1));
    }
    return { event, score };
  }).filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((h) => [h.event.id, h.score]);
}

function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const WORDS = ["session", "log", "cache", "memoria", "src/core/session-log.ts", "render", "sidebar", "tema", "test", "typecheck",
  "plan", "task", "evidence", "code.symbol.changed", "import", "vault", "città", "perché", "il", "the", "x", "refresh", "index"];
const QUERIES = ["session cache", "memoria perché città", "src/core/session-log.ts render", "il the", "", "plan task evidence typecheck",
  "code.symbol.changed import", "vault", "sidebar tema refresh index", "assente", "log log log", "E3 e3"];

function phrase(random: () => number, size: number): string {
  return Array.from({ length: size }, () => WORDS[Math.floor(random() * WORDS.length)]).join(" ");
}

function assertSameSearch(store: MemoryStore, search = (query: string, limit: number) => store.search(query, { limit })): void {
  for (const query of QUERIES) {
    for (const limit of [1, 5, 12, 400]) {
      const actual = search(query, limit).map((hit) => [hit.event.id, hit.score]);
      const expected = referenceSearch(store.all(), query, limit);
      assert.equal(actual.length, expected.length, `${query}/${limit}`);
      actual.forEach((row, i) => {
        assert.equal(row[0], expected[i]![0], `${query}/${limit}/${i}`);
        assert.ok(Object.is(row[1], expected[i]![1]), `${query}/${limit}/${i} score`);
      });
    }
  }
}

test("memory search: the compact index ranks exactly like the full rescan, ties and appends included", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memeq-"));
  const random = prng(7);
  writeFileSync(join(dir, "s-eq.memory.events.jsonl"), [
    JSON.stringify({ id: "E1", type: "legacy", domain: "notes", subject: "session", summary: "cache legacy", body: "città" }),
    JSON.stringify({ id: "e2", type: "legacy", domain: "notes", subject: "render", summary: "sidebar" }),
    "{rotta",
  ].join("\n") + "\n");
  const writer = MemoryStore.open(dir, "s-eq");
  writer.appendMany(Array.from({ length: 300 }, (_, i) => ({
    type: i % 3 ? "code.symbol.changed" : "plan.task.evidence", domain: i % 3 ? "code" : "plan",
    subject: phrase(random, 2), summary: phrase(random, 4), body: i % 5 ? phrase(random, 12) : "session cache",
    terms: phrase(random, 3).split(" "), createdAt: i,
  })));
  appendFileSync(sessionLogFile(dir, "s-eq"), '{"type":"memory","data":{"id":"E2","subject":"duplicato"}}\n{"type":"memory","data":\n');
  const store = MemoryStore.open(dir, "s-eq");
  assertSameSearch(store);
  writer.appendMany(Array.from({ length: 40 }, () => ({ type: "note", domain: "notes", subject: phrase(random, 2), summary: phrase(random, 3) })));
  store.refresh();
  assertSameSearch(store);
  const filtered = store.search("session cache", { limit: 5, domain: "plan" }).map((hit) => hit.event.domain);
  assert.ok(filtered.every((domain) => domain === "plan"));
});

test("memory search view: a shared view returns the same hits and events as a freshly opened store", () => {
  clearMemorySearchViews();
  const dir = mkdtempSync(join(tmpdir(), "talos-memview-"));
  const random = prng(11);
  writeFileSync(join(dir, "s-view.memory.events.jsonl"), [
    JSON.stringify({ id: "E1", type: "legacy", domain: "notes", subject: "session", summary: "cache legacy", body: "città" }),
    JSON.stringify({ id: "e2", type: "legacy", domain: "notes", subject: "render", summary: "sidebar" }),
    "{rotta",
    JSON.stringify({ id: "E9", subject: "riga parziale" }),
  ].join("\n"));
  const writer = MemoryStore.open(dir, "s-view");
  const write = (count: number) => writer.appendMany(Array.from({ length: count }, (_, i) => ({
    type: "code.symbol.changed", domain: i % 2 ? "code" : "plan", subject: phrase(random, 2), summary: phrase(random, 4),
    body: phrase(random, 10), terms: phrase(random, 3).split(" "), links: [{ rel: "touches", target: phrase(random, 1) }],
  })));
  write(200);
  appendFileSync(sessionLogFile(dir, "s-view"), '{"type":"memory","data":{"id":"e1","subject":"duplicato"}}\n{"type":"memory","data":null}\n');
  const check = () => {
    const store = MemoryStore.open(dir, "s-view");
    assertSameSearch(store, (query, limit) => searchScopeMemories(dir, "s-view", query, limit));
    for (const query of QUERIES) {
      assert.deepEqual(searchScopeMemories(dir, "s-view", query, 12), store.search(query, { limit: 12 }), query);
    }
  };
  check();
  write(30);
  check();
  appendFileSync(join(dir, "s-view.memory.events.jsonl"), "\n" + JSON.stringify({ id: "L5", subject: "session cache nuova" }) + "\n");
  check();
  writeFileSync(sessionLogFile(dir, "s-view"), '{"type":"memory","data":{"id":"N1","subject":"session"}}\n');
  check();
  clearMemorySearchViews();
});

function referenceRecords(file: string): Map<string, { records: unknown[]; corrupt: number }> {
  const raw = readFileSync(file);
  const end = raw.lastIndexOf(0x0a);
  const out = new Map<string, { records: unknown[]; corrupt: number }>();
  const slot = (type: string) => out.get(type) ?? (out.set(type, { records: [], corrupt: 0 }), out.get(type)!);
  let seq = 0;
  if (end < 0) return out;
  for (const line of raw.subarray(0, end).toString("utf8").split("\n")) {
    const match = /^\{"type":"([a-z_]+)"/.exec(line);
    if (!match || !(SESSION_RECORD_TYPES as readonly string[]).includes(match[1]!)) continue;
    try {
      const row = JSON.parse(line) as { type: string; seq?: number };
      row.seq = seq++;
      slot(row.type).records.push(row);
    } catch {
      slot(match[1]!).corrupt++;
    }
  }
  return out;
}

function assertSameRecords(file: string): void {
  const expected = referenceRecords(file);
  for (const type of SESSION_RECORD_TYPES) {
    const view = readSessionRecords(file, type);
    const want = expected.get(type) ?? { records: [], corrupt: 0 };
    assert.deepEqual(view.records, want.records, type);
    assert.equal(view.corrupt, want.corrupt, type);
    assert.equal(countSessionRecords(file, type), want.records.length, type);
    for (const from of [0, 1, 3, want.records.length]) {
      const slice = readSessionRecordsFrom(file, type, from);
      assert.equal(slice.total, want.records.length);
      assert.deepEqual(slice.records, want.records.slice(from), `${type} da ${from}`);
    }
  }
}

test("session log: block reads and the byte budget return the same records as a whole-file parse", () => {
  const previous = configureSessionLogCache({ chunkBytes: 7, parsedBudgetBytes: 120 });
  try {
    clearSessionLogCache();
    const base = mkdtempSync(join(tmpdir(), "talos-logeq-"));
    const file = sessionLogFile(base, "s-log");
    appendSessionRecords(base, "s-log", [
      { type: "memory", data: { id: "E1", subject: "perché città 漢字 \u{1F642}" } },
      { type: "timing", data: { event: "run_start" } },
      { type: "usage", data: { n: 1 }, legacy: true },
    ]);
    appendFileSync(file, '{"id":"x","parentId":null}\n{"type":"memory","data":{"id":"E2"},"type":"room"}\n{"type":"memory","data":\n{"type":"sconosciuto","data":1}\n\n');
    appendSessionRecords(base, "s-log", [{ type: "memory", data: { id: "E3", body: "x".repeat(50), seq: 99 } }]);
    appendFileSync(file, '{"type":"memory","data":{"id":"E4","subject":"metà');
    assertSameRecords(file);
    appendFileSync(file, ' riga"}}\n');
    appendSessionRecords(base, "s-log", [{ type: "room", data: { id: "R1" } }, { type: "rooms", data: [{ id: "R2" }] }]);
    assertSameRecords(file);
    const generation = readSessionRecords(file, "memory").generation;
    writeFileSync(file, '{"type":"memory","data":{"id":"N1"}}\n');
    assertSameRecords(file);
    assert.notEqual(readSessionRecords(file, "memory").generation, generation);
  } finally {
    configureSessionLogCache(previous);
    clearSessionLogCache();
  }
});
