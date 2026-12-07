import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getKingdomScribe, _resetScribes } from "../src/gobidgroup/kingdom-scribe.js";
import { RoomMemory } from "../src/gobidgroup/room-memory.js";
import { acquireLockSync, withLockSync } from "../src/gobidgroup/file-lock.js";
import type { Message } from "../src/core/types.js";

function turn(slug: string, n: number): Message[] {
  return [
    { role: "user", content: [{ type: "text", text: `INPUT_UTENTE\nlavoro ${slug} numero ${n}` }] },
    { role: "assistant", content: [{ type: "tool_call", id: `c${slug}${n}`, name: "write_file", input: { path: `src/${slug}-${n}.ts` } }] },
    { role: "tool", content: [{ type: "tool_result", callId: `c${slug}${n}`, output: `scritto src/${slug}-${n}.ts`, isError: false }] },
    { role: "assistant", content: [{ type: "text", text: `fatto ${slug} ${n}` }] },
  ];
}

function tmpStore(): { dir: string; store: string } {
  const dir = mkdtempSync(join(tmpdir(), "scribe-"));
  return { dir, store: "kw-regno" };
}

test("scribe: append paralleli da piu' vassalli senza id collisi ne righe corrotte", async () => {
  _resetScribes();
  const { dir, store } = tmpStore();
  const scribe = getKingdomScribe(dir, store, 8);

  const vassalli = ["auth", "ui", "data"];
  const perVassallo = 20;
  const all: Promise<unknown>[] = [];
  for (const v of vassalli) {
    for (let i = 1; i <= perVassallo; i += 1) {
      all.push(scribe.submitRoom({ messages: turn(v, i), namespace: v, createdAt: Date.now() + i }));
    }
  }
  await Promise.all(all);

  const file = join(dir, `${store}.jsonl`);
  assert.ok(existsSync(file));
  const rows = readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as { type: string; data: unknown });
  const lines = rows.filter((row) => row.type === "room");
  assert.equal(lines.length, vassalli.length * perVassallo);
  const ids = new Set<string>();
  for (const line of lines) {
    const rec = line.data as { room: string; level: number };
    assert.equal(rec.level, 0);
    assert.ok(!ids.has(rec.room), `id duplicato: ${rec.room}`);
    ids.add(rec.room);
  }

  for (const v of vassalli) {
    const got = [...ids].filter((id) => id.startsWith(`${v}-R`)).map((id) => Number(id.slice(`${v}-R`.length))).sort((a, b) => a - b);
    assert.deepEqual(got, Array.from({ length: perVassallo }, (_, i) => i + 1), `id namespaced di ${v}`);
  }

  const mem = RoomMemory.open(dir, store);
  assert.equal(mem.all().length, vassalli.length * perVassallo);
});

test("scribe: serializzazione preserva l'ordine di submit per-namespace", async () => {
  _resetScribes();
  const { dir, store } = tmpStore();
  const scribe = getKingdomScribe(dir, store, 8);
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) => scribe.submitRoom({ messages: turn("seq", i + 1), namespace: "seq", createdAt: Date.now() })),
  );
  const ids = results.map((r) => r.room);
  assert.deepEqual(ids, Array.from({ length: 10 }, (_, i) => `seq-R${i + 1}`));
});

test("file-lock: mutua esclusione e rilascio", () => {
  const dir = mkdtempSync(join(tmpdir(), "lock-"));
  const target = join(dir, "data.jsonl");
  const release = acquireLockSync(target, { timeoutMs: 200 });
  assert.throws(() => acquireLockSync(target, { timeoutMs: 50, retryMs: 5 }), /timeout/);
  release();
  const r2 = withLockSync(target, () => 42, { timeoutMs: 200 });
  assert.equal(r2, 42);
});

test("file-lock: un lock stale viene forzato", () => {
  const dir = mkdtempSync(join(tmpdir(), "lock-stale-"));
  const target = join(dir, "data.jsonl");
  acquireLockSync(target, { timeoutMs: 200 });
  const release = acquireLockSync(target, { timeoutMs: 500, staleMs: 0, retryMs: 5 });
  release();
  assert.ok(true);
});
