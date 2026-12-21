import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildContextPack, MEMORY_RECALL_POINTER } from "../src/core/context-pack.js";
import type { ContextStoreSnapshot } from "../src/gobidgroup/context-snapshot.js";

function pack(t: { after(fn: () => void): void }, options: { memory?: string; env?: NodeJS.ProcessEnv; empty?: boolean; inherited?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "talos-context-pack-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let searches = 0;
  const snapshot: ContextStoreSnapshot = { key: "k", signature: "s", pool: [], packet: () => options.memory ?? "", retrieve: () => { searches++; return []; } };
  const result = buildContextPack({ compile: { sessionDir: dir, scopeId: "s1", userText: "ordini", snapshot }, env: options.env ?? {},
    sessionWasEmpty: options.empty ?? false, inheritedFrame: options.inherited ?? false, learning: "tuned", store: { dir, storeId: "s1", scope: "general" } });
  return { ...result, searches };
}

test("by default the memory stays outside: a pointer, no search and no pack reported in the ledger", t => {
  assert.deepEqual(pack(t), { block: MEMORY_RECALL_POINTER, debug: "", searches: 0 });
  assert.equal(pack(t, { empty: true, memory: "ricordo" }).block, MEMORY_RECALL_POINTER);
  assert.equal(pack(t, { empty: true, inherited: true }).block, MEMORY_RECALL_POINTER);
});

test("a new session without memory gets no pointer", t => {
  assert.equal(pack(t, { empty: true }).block, "");
});

test("the inline pack is compiled and its real size is reported", t => {
  const result = pack(t, { memory: "ricordo", env: { TALOS_CONTEXT_PACK_INLINE: "1" } });
  assert.ok(result.searches > 0);
  assert.notEqual(result.block, MEMORY_RECALL_POINTER);
  assert.ok(result.block);
  assert.ok(result.stats && result.stats.tokens > 0);
});
