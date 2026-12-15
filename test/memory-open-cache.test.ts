import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearMemoryStoreSnapshots, MemoryStore } from "../src/gobidgroup/memory-store.js";
import { clearMemorySearchViews, readScopeMemory } from "../src/gobidgroup/memory-search-view.js";
import {
  appendSessionRecords,
  clearSessionLogCache,
  countSessionRecords,
  sessionLogFile,
  sessionLogHasRecords,
  SESSION_RECORD_TYPES,
  type SessionRecordType,
} from "../src/core/session-log.js";
import { Session } from "../src/core/session.js";

const MEMORY_TYPES: readonly SessionRecordType[] = ["memory", "room", "rooms"];

function cold(dir: string, scope: string) {
  clearMemoryStoreSnapshots();
  clearSessionLogCache();
  const store = MemoryStore.open(dir, scope);
  return { all: store.all(), hits: store.search("sidebar cache", { limit: 12 }) };
}

test("MemoryStore.open: a reopened store equals a cold open after appends, legacy edits and rewrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-opencache-"));
  writeFileSync(join(dir, "s-c.memory.events.jsonl"), JSON.stringify({ id: "L1", subject: "legacy sidebar" }) + "\n");
  const writer = MemoryStore.open(dir, "s-c");
  writer.appendMany(Array.from({ length: 50 }, (_, i) => ({ type: "note", domain: "notes", subject: `sidebar ${i}`, summary: "cache" })));
  const check = () => {
    const warm = MemoryStore.open(dir, "s-c");
    const reference = cold(dir, "s-c");
    assert.deepEqual(warm.all(), reference.all);
    assert.deepEqual(warm.search("sidebar cache", { limit: 12 }), reference.hits);
    MemoryStore.open(dir, "s-c");
  };
  MemoryStore.open(dir, "s-c");
  check();
  MemoryStore.open(dir, "s-c").append({ type: "note", domain: "notes", subject: "nuova sidebar", summary: "dopo la cache" });
  check();
  appendFileSync(sessionLogFile(dir, "s-c"), '{"type":"memory","data":{"id":"e3","subject":"duplicato"}}\n');
  check();
  appendFileSync(join(dir, "s-c.memory.events.jsonl"), JSON.stringify({ id: "L2", subject: "legacy nuova" }) + "\n");
  check();
  writeFileSync(sessionLogFile(dir, "s-c"), '{"type":"memory","data":{"id":"N1","subject":"riscritto"}}\n');
  check();
  const a = MemoryStore.open(dir, "s-c"), b = MemoryStore.open(dir, "s-c");
  a.append({ type: "note", domain: "notes", subject: "solo a", summary: "x" });
  assert.equal(b.count() + 1, a.count());
  clearMemoryStoreSnapshots();
});

test("recall lookup by id returns the same event as MemoryStore.byIds", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-byid-"));
  const store = MemoryStore.open(dir, "s-id");
  store.appendMany([{ type: "a", domain: "notes", subject: "uno", summary: "x" }, { id: "e9", type: "b", domain: "plan", subject: "due", summary: "y" }]);
  appendFileSync(sessionLogFile(dir, "s-id"), '{"type":"memory","data":{"id":"E9","subject":"duplicato"}}\n');
  clearMemorySearchViews();
  for (const id of ["E1", "e1", "E9", "e9", "E404"]) assert.deepEqual(readScopeMemory(dir, "s-id", id), MemoryStore.open(dir, "s-id").byIds([id])[0], id);
  clearMemorySearchViews();
});

test("sessionLogHasRecords agrees with countSessionRecords, including tricky lines and growth", () => {
  const base = mkdtempSync(join(tmpdir(), "talos-presence-"));
  const file = sessionLogFile(base, "s-p");
  const expected = () => { clearSessionLogCache(); return MEMORY_TYPES.some((type) => countSessionRecords(file, type) > 0); };
  const agree = () => {
    const want = expected();
    clearSessionLogCache();
    assert.equal(sessionLogHasRecords(file, MEMORY_TYPES), want);
    assert.equal(sessionLogHasRecords(file, MEMORY_TYPES), want);
    countSessionRecords(file, "timing");
    assert.equal(sessionLogHasRecords(file, MEMORY_TYPES), want);
  };
  appendSessionRecords(base, "s-p", [{ type: "timing", data: { a: 1 } }, { type: "usage", data: { b: 2 } }]);
  agree();
  appendFileSync(file, '{"type":"memory","data":\n{"id":"x","message":{"role":"user","content":"{\\"type\\":\\"memory\\""}}\n');
  agree();
  const presenceBefore = sessionLogHasRecords(file, MEMORY_TYPES);
  appendFileSync(file, '{"type":"memory","data":{"id":"E1"}}');
  assert.equal(sessionLogHasRecords(file, MEMORY_TYPES), presenceBefore);
  agree();
  appendFileSync(file, "\n");
  assert.equal(sessionLogHasRecords(file, MEMORY_TYPES), true);
  agree();
  writeFileSync(file, '{"type":"timing","data":{},"type":"room"}\n');
  agree();
  writeFileSync(file, '{"type":"usage","data":{}}\n');
  agree();
  for (const type of SESSION_RECORD_TYPES) assert.equal(typeof countSessionRecords(file, type), "number");
  clearSessionLogCache();
});

test("fork uses the live session history, identical to reloading it from disk", () => {
  const base = mkdtempSync(join(tmpdir(), "talos-forklive-"));
  const live = Session.create(base, "s-live");
  for (let i = 0; i < 6; i++) live.append({ role: i % 2 ? "assistant" : "user", content: [{ type: "text", text: `messaggio ${i}` }] });
  live.cool({ all: true });
  assert.deepEqual(live.history(), Session.load(base, "s-live").history());
});
