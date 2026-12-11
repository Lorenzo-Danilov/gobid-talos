import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import type { ToolContext } from "../src/core/types.js";

function planHarness(dir: string) {
  const registry = createToolRegistry({});
  const ctx: ToolContext = { cwd: dir, sessionDir: dir, sessionId: "owner", signal: new AbortController().signal, confirm: async () => true };
  return async (name: string, args: Record<string, unknown>) => {
    const result = await registry.get(name)!.handler(args, ctx);
    return typeof result === "string" ? { output: result, isError: false } : { output: result.output, isError: result.isError === true };
  };
}

test("una nuova richiesta senza group crea una lista nuova invece di allungare quella esistente", async () => {
  const dir = mkdtempSync(join(tmpdir(), "plan-lists-"));
  try {
    const call = planHarness(dir);
    await call("gobidgroup_plan", { title: "Colonna laterale", tasks: ["Disegna", "Collega"] });
    const second = await call("gobidgroup_plan", { title: "Video del README", tasks: ["Registra", "Converti"] });
    assert.equal(second.isError, false, second.output);
    const third = await call("gobidgroup_plan", { title: "Video del README", tasks: ["Altro"] });
    assert.equal(third.isError, false, third.output);
    const store = GobidGroupPlanStore.open(dir, "owner");
    assert.deepEqual(store.castles().map((castle) => castle.slug), ["master", "video-del-readme", "video-del-readme-2"]);
    assert.deepEqual(store.castle("master")!.tasks.map((task) => task.title), ["Disegna", "Collega"]);
    const same = await call("gobidgroup_plan", { title: "Colonna laterale", tasks: ["Disegna", "Collega"] });
    assert.match(same.output, /gia' presente/);
    assert.equal(GobidGroupPlanStore.open(dir, "owner").castles().length, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("le liste future si mettono in coda in ordine con after", async () => {
  const dir = mkdtempSync(join(tmpdir(), "plan-lists-"));
  try {
    const call = planHarness(dir);
    await call("gobidgroup_plan", { group: "uno", title: "Primo", tasks: ["A"] });
    await call("gobidgroup_plan", { group: "due", title: "Secondo", after: "uno", tasks: ["B"] });
    await call("gobidgroup_plan", { group: "tre", title: "Terzo", after: "due", tasks: ["C"] });
    const status = JSON.parse((await call("gobidgroup_status", {})).output);
    assert.equal(status.summary.groups, 3);
    const store = GobidGroupPlanStore.open(dir, "owner");
    assert.deepEqual(store.castles().map((castle) => [castle.slug, castle.after ?? null]), [["uno", null], ["due", "uno"], ["tre", "due"]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("una lista completa non si allarga: serve una lista nuova o reopen esplicito", async () => {
  const dir = mkdtempSync(join(tmpdir(), "plan-lists-"));
  try {
    const call = planHarness(dir);
    await call("gobidgroup_plan", { group: "fatto", title: "Fatto", tasks: ["A"] });
    await call("gobidgroup_mark", { group: "fatto", task: "T01", status: "running" });
    await call("gobidgroup_mark", { group: "fatto", task: "T01", status: "completed", evidence: "test/plan-lists.test.ts verde" });
    assert.equal(GobidGroupPlanStore.open(dir, "owner").castle("fatto")!.tasks[0]!.status, "completed");
    const refused = await call("gobidgroup_addtasks", { group: "fatto", tasks: ["Nuovo lavoro"] });
    assert.equal(refused.isError, true);
    assert.match(refused.output, /lista nuova|altra lista/);
    assert.match(refused.output, /after="fatto"/);
    const reopened = await call("gobidgroup_addtasks", { group: "fatto", tasks: ["Passo mancante"], reopen: true });
    assert.equal(reopened.isError, false, reopened.output);
    await call("gobidgroup_plan", { group: "aperto", title: "Aperto", tasks: ["A"] });
    const open = await call("gobidgroup_addtasks", { group: "aperto", tasks: ["B"] });
    assert.equal(open.isError, false, open.output);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("istruzioni e descrizioni chiedono una lista per lavoro", () => {
  const dir = mkdtempSync(join(tmpdir(), "plan-lists-"));
  try {
    const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } });
    assert.match(config.system, /own list|lista per lavoro/);
    const registry = createToolRegistry({});
    assert.match(registry.get("gobidgroup_plan")!.description, /after/);
    assert.match(registry.get("gobidgroup_addtasks")!.description, /lista nuova/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
