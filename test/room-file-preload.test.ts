import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gobidgroupMarkTool } from "../src/tools/builtin.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

test("gobidgroup_mark running: @file pre-carica il contenuto, non solo il path", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-fp-"));
  writeFileSync(join(dir, "spec.md"), "# Specifica\nRequisito: calcolo IVA al 22%", "utf8");

  const store = GobidGroupPlanStore.open(dir, "sx");
  store.setCastle("master", "Piano", ["T01 leggi la spec @file:spec.md"]);

  const out = await gobidgroupMarkTool.handler(
    { task: "T01", status: "running" },
    { cwd: dir, signal: new AbortController().signal, confirm: async () => true, sessionId: "sx", sessionDir: dir },
  );

  assert.match(out, /BEGIN FILE spec\.md/);
  assert.match(out, /calcolo IVA al 22%/);
  assert.match(out, /NON rileggerli con read_file/i);
});

test("gobidgroup_mark running: @file mancante segnalato senza crash", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-fp2-"));
  const store = GobidGroupPlanStore.open(dir, "sx");
  store.setCastle("master", "Piano", ["T01 usa @file:assente.txt"]);

  const out = await gobidgroupMarkTool.handler(
    { task: "T01", status: "running" },
    { cwd: dir, signal: new AbortController().signal, confirm: async () => true, sessionId: "sx", sessionDir: dir },
  );
  assert.match(out, /assente\.txt \(non trovato\)/);
});

test("gobidgroup_mark completed: rifiuta chiusure senza prova concreta", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-proof-"));
  const store = GobidGroupPlanStore.open(dir, "sx");
  store.setCastle("master", "Piano", ["Implementa il parser"]);
  const ctx = { cwd: dir, signal: new AbortController().signal, confirm: async () => true, sessionId: "sx", sessionDir: dir };
  const denied = await gobidgroupMarkTool.handler({ task: "T01", status: "completed" }, ctx) as { output?: string; isError?: boolean };
  assert.equal(denied.isError, true);
  assert.match(String(denied.output), /NON completata/);
  assert.equal(GobidGroupPlanStore.open(dir, "sx").castle("master")?.tasks[0]?.status, "pending");
  const accepted = await gobidgroupMarkTool.handler({
    task: "T01", status: "completed", evidence: "src/parser.ts aggiornato; bun test: passed",
  }, ctx);
  assert.match(accepted, /completed/);
  assert.match(GobidGroupPlanStore.open(dir, "sx").castle("master")?.tasks[0]?.evidence?.[0] ?? "", /parser\.ts/);
});

test("gobidgroup_mark completed: accetta il ledger di tool eseguiti senza duplicare una prova dichiarata", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-grounded-proof-"));
  const store = GobidGroupPlanStore.open(dir, "sx");
  store.setCastle("master", "Piano", ["Implementa il parser"]);
  store.mark("master", "T01", "running");
  store.addEvidence("master", "T01", "tool=edit_file; target=src/parser.ts; result=modifica applicata");
  const ctx = { cwd: dir, signal: new AbortController().signal, confirm: async () => true, sessionId: "sx", sessionDir: dir };
  const accepted = await gobidgroupMarkTool.handler({ task: "T01", status: "completed" }, ctx);
  assert.match(accepted, /completed/);
  const task = GobidGroupPlanStore.open(dir, "sx").castle("master")?.tasks[0];
  assert.equal(task?.status, "completed");
  assert.equal(task?.evidence?.length, 1);
  assert.match(task?.evidence?.[0] ?? "", /tool=edit_file/);
});
