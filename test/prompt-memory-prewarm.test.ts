import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { clearMemorySearchViews, searchScopeMemories, warmScopeMemories } from "../src/gobidgroup/memory-search-view.js";
import { clearSessionLogCache, primeSessionLog, readSessionRecords, sessionLogFile, SESSION_RECORD_TYPES } from "../src/core/session-log.js";
import { clearSessionScanCache, refreshSessionIndex, searchSessions, warmSessionIndex } from "../src/gobidgroup/session-search.js";

const reset = () => { clearMemorySearchViews(); clearSessionLogCache(); clearSessionScanCache(); };
import { findPromptMemories } from "../src/core/prompt-memories.js";
import { prewarmPromptMemories, schedulePromptMemoryPrewarm } from "../src/core/prompt-memory-prewarm.js";

function corpus(): string {
  const dir = mkdtempSync(join(tmpdir(), "talos-prewarm-"));
  for (const scope of ["s-uno", "s-due", "s-tre"]) {
    MemoryStore.open(dir, scope).appendMany([
      { type: "decision.made", domain: "decisions", subject: `sidebar tema ${scope}`, summary: "colore dei pulsanti dettagli", terms: ["sidebar"] },
      { type: "note.added", domain: "notes", subject: "cache memoria", summary: `rss alta in ${scope}` },
    ]);
  }
  return dir;
}

test("prewarm: candidates after warming are identical to a cold run", async () => {
  const dir = corpus();
  const ctx = { sessionDir: dir, sessionId: "s-nuova" };
  clearMemorySearchViews();
  const cold = findPromptMemories(ctx, "sidebar tema colore pulsanti");
  clearMemorySearchViews();
  assert.equal(await prewarmPromptMemories(ctx, new AbortController().signal), 4);
  assert.deepEqual(findPromptMemories(ctx, "sidebar tema colore pulsanti"), cold);
  MemoryStore.open(dir, "s-due").append({ type: "note.added", domain: "notes", subject: "sidebar nuova", summary: "dopo il preriscaldamento" });
  const after = findPromptMemories(ctx, "sidebar nuova preriscaldamento");
  clearMemorySearchViews();
  assert.deepEqual(findPromptMemories(ctx, "sidebar nuova preriscaldamento"), after);
  clearMemorySearchViews();
});

function bigCorpus(): string {
  const dir = mkdtempSync(join(tmpdir(), "talos-prewarm-steps-"));
  for (const scope of ["s-alfa", "s-beta"]) {
    MemoryStore.open(dir, scope).appendMany(Array.from({ length: 40 }, (_, i) => ({
      type: "code.symbol.changed", domain: i % 3 ? "code" : "plan", subject: `sidebar ${i % 7} perché`, summary: `cache memoria ${i}`,
      body: "tema colore ".repeat(i % 5 + 1), terms: [`t${i % 4}`],
    })));
    const msg = (ts: number, role: string, text: string) => JSON.stringify({ id: `n${ts}`, parentId: null, ts, message: { role, content: [{ type: "text", text }] } }) + "\n";
    appendFileSync(sessionLogFile(dir, scope), Array.from({ length: 30 }, (_, i) => msg(i, i % 2 ? "assistant" : "user", `parliamo di sidebar ${scope} ${i}`)).join(""));
  }
  writeFileSync(join(dir, "s-vuota.jsonl"), '{"type":"timing","data":{}}\n');
  return dir;
}

function snapshot(dir: string) {
  const ctx = { sessionDir: dir, sessionId: "s-nuova" };
  return {
    prompt: ["sidebar tema colore", "cache memoria perché", "parliamo sidebar s-beta"].map((q) => findPromptMemories(ctx, q)),
    records: ["s-alfa", "s-beta"].map((s) => SESSION_RECORD_TYPES.map((t) => readSessionRecords(sessionLogFile(dir, s), t).records)),
    sessions: searchSessions(dir, "sidebar parliamo", { limit: 12 }),
    index: refreshSessionIndex(dir).entries.map((e) => ({ ...e })),
  };
}

test("prewarm: tiny steps and a prompt arriving midway give the same results as a cold run", async () => {
  const dir = bigCorpus();
  reset();
  const cold = snapshot(dir);
  reset();
  rmSync(join(dir, "session-index.json"));
  await prewarmPromptMemories({ sessionDir: dir, sessionId: "s-nuova" }, new AbortController().signal, { logBytes: 97, memoryRows: 3, sessionBytes: 113 });
  assert.deepEqual(snapshot(dir), cold);
  reset();
  assert.equal(primeSessionLog(sessionLogFile(dir, "s-alfa"), 50), false);
  assert.equal(warmScopeMemories(dir, "s-alfa", 5), false);
  assert.deepEqual(searchScopeMemories(dir, "s-alfa", "sidebar tema", 12), MemoryStore.open(dir, "s-alfa").search("sidebar tema", { limit: 12 }));
  rmSync(join(dir, "session-index.json"));
  assert.equal(warmSessionIndex(dir, 40), false);
  assert.deepEqual(snapshot(dir), cold);
  reset();
});

test("prewarm: can be disabled and stops when aborted", async () => {
  const dir = corpus();
  const controller = new AbortController();
  controller.abort();
  assert.equal(await prewarmPromptMemories({ sessionDir: dir, sessionId: "s-x" }, controller.signal), 0);
  let done = -1;
  const stop = schedulePromptMemoryPrewarm({ sessionDir: dir, sessionId: "s-x" }, { delayMs: 0, env: { TALOS_MEMORY_PREWARM: "0" }, onDone: (n) => { done = n; } });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(done, -1);
  stop();
  const stop2 = schedulePromptMemoryPrewarm({ sessionDir: dir, sessionId: "s-x" }, { delayMs: 0, onDone: (n) => { done = n; } });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(done, 4);
  stop2();
  clearMemorySearchViews();
});

test("the prewarm leaves the event loop free at least as long as each slice keeps it busy", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-prewarm-duty-"));
  try {
    for (let s = 0; s < 6; s++) {
      mkdirSync(join(dir, `s-duty${s}`), { recursive: true });
      writeFileSync(join(dir, `s-duty${s}.jsonl`), Array.from({ length: 4000 }, (_, i) => JSON.stringify({ id: `n${i}`, message: { role: "user", content: [{ type: "text", text: `riga ${i} con parole da indicizzare `.repeat(4) }] } })).join("\n") + "\n");
    }
    let ticks = 0;
    const probe = setInterval(() => { ticks++; }, 1);
    const started = performance.now();
    await prewarmPromptMemories({ sessionDir: dir, sessionId: "s-duty0" }, new AbortController().signal, { logBytes: 16 << 10, memoryRows: 20, sessionBytes: 16 << 10 });
    clearInterval(probe);
    const elapsed = performance.now() - started;
    assert.ok(ticks >= elapsed / 20, `timers ran ${ticks} times in ${Math.round(elapsed)} ms`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
