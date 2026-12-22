import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gobidgroupMarkTool } from "../src/tools/builtin.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

const text = (value: unknown) => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");

function plan(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), "talos-mark-next-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = GobidGroupPlanStore.open(dir, "sx");
  store.setCastle("master", "Piano", ["Scrivi il parser", "Scrivi i test", "Documenta"]);
  store.mark("master", "T01", "running");
  const ctx = { cwd: dir, signal: new AbortController().signal, confirm: async () => true, sessionId: "sx", sessionDir: dir };
  const tasks = () => GobidGroupPlanStore.open(dir, "sx").castle("master")!.tasks.map((task) => task.status);
  return { ctx, tasks };
}

test("gobidgroup_mark completed con next chiude un passo e avvia il successivo in una chiamata", async t => {
  const { ctx, tasks } = plan(t);
  const out = text(await gobidgroupMarkTool.handler({ task: "T01", status: "completed", evidence: "src/parser.ts; bun test: 4 passed", next: "T02" }, ctx));
  assert.match(out, /T01 .*-> completed[\s\S]*T02 .*-> running/);
  assert.deepEqual(tasks(), ["completed", "running", "pending"]);
});

test("senza prova il passo non si chiude e il successivo non parte", async t => {
  const { ctx, tasks } = plan(t);
  const result = await gobidgroupMarkTool.handler({ task: "T01", status: "completed", next: "T02" }, ctx);
  assert.equal((result as { isError?: boolean }).isError, true);
  assert.match(text(result), /NON completata/);
  assert.deepEqual(tasks(), ["running", "pending", "pending"]);
});

test("un next inesistente e' un errore, ma il passo chiuso resta chiuso", async t => {
  const { ctx, tasks } = plan(t);
  const result = await gobidgroupMarkTool.handler({ task: "T01", status: "completed", evidence: "src/parser.ts; bun test: ok", next: "T09" }, ctx);
  assert.equal((result as { isError?: boolean }).isError, true);
  assert.match(text(result), /attivita non trovata: master\/T09/);
  assert.deepEqual(tasks(), ["completed", "pending", "pending"]);
});
