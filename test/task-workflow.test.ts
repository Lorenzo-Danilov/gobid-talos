import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRegistry } from "../src/core/bootstrap.js";
import type { ToolContext, ToolHandlerOutput } from "../src/core/types.js";
import { toolListTool } from "../src/tools/discovery.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "talos-task-workflow-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ctx: ToolContext = { cwd: dir, sessionDir: dir, sessionId: "owner", signal: new AbortController().signal, confirm: async () => true };
  const registry = createToolRegistry({});
  return {
    dir, ctx, registry,
    store: () => GobidGroupPlanStore.open(dir, "owner", { strict: true }),
    call: async (name: string, args: Record<string, unknown> = {}, context = ctx) => {
      const output = await registry.get(name)!.handler(args, context);
      return typeof output === "string" ? { output } : output as ToolHandlerOutput;
    },
  };
}

test("plan retries and explicit replacement preserve the intended scope", async (t) => {
  const h = setup(t);
  const args = { title: "Delivery", tasks: ["Implementa API", "Verifica API"] };
  await h.call("gobidgroup_plan", args);
  const store = h.store();
  store.mark("master", "T01", "completed", "src/api.ts aggiornato; bun test passed");
  store.addNote("master", "T02", "Verificare anche il caso vuoto");
  const before = readFileSync(join(h.dir, "owner.castle.json"), "utf8");
  await h.call("gobidgroup_plan", args);
  assert.equal(readFileSync(join(h.dir, "owner.castle.json"), "utf8"), before);
  const replaced = await h.call("gobidgroup_plan", { group: "master", tasks: ["Un altro task"] });
  assert.equal(replaced.isError, true);
  assert.equal(readFileSync(join(h.dir, "owner.castle.json"), "utf8"), before);
  await h.call("gobidgroup_plan", { tasks: ["Un altro task"], replace: true });
  assert.equal(h.store().castle("master")?.tasks[0]?.title, "Un altro task");
  assert.equal(h.store().castle("master")?.tasks[0]?.status, "pending");
  assert.ok(!readdirSync(h.dir).some((file) => file.endsWith(".tmp")));
});

test("invalid or oversized plans cannot silently drop requested work", async (t) => {
  const h = setup(t);
  for (const tasks of [[], [" "], ["@skill:a"], [{}], Array.from({ length: 17 }, (_, i) => `Task ${i}`)]) {
    await assert.rejects(h.call("gobidgroup_plan", { tasks }));
    assert.equal(h.store().castles().length, 0);
  }
  await h.call("gobidgroup_plan", { tasks: Array.from({ length: 15 }, (_, i) => `Task ${i}`) });
  await assert.rejects(h.call("gobidgroup_addrooms", { tasks: ["New A", "New B"] }));
  assert.equal(h.store().castle("master")?.tasks.length, 15);
  await h.call("gobidgroup_addrooms", { tasks: ["New A"] });
  assert.equal(h.store().castle("master")?.tasks.length, 16);
});

test("dependency checks cover forward references, unfinished work and cycles", async (t) => {
  const h = setup(t);
  await h.call("gobidgroup_plan", { castle: "api", tasks: ["Implementa API"], after: "storage" });
  assert.equal((await h.call("gobidgroup_mark", { castle: "api", task: "T01", status: "running" })).isError, true);
  await h.call("gobidgroup_plan", { castle: "storage", tasks: ["Migra DB"] });
  assert.equal((await h.call("gobidgroup_mark", { castle: "api", task: "T01", evidence: "bun test passed; API verificata" })).isError, true);
  const circular = await h.call("gobidgroup_plan", { castle: "storage", tasks: ["Migra DB"], after: "api", replace: true });
  assert.equal(circular.isError, true);
  assert.equal(h.store().castle("storage")?.after, undefined);
  await h.call("gobidgroup_mark", { castle: "storage", task: "T01", evidence: "bun test: migrazione DB passed" });
  await h.call("gobidgroup_mark", { castle: "api", task: "T01", status: "running" });
  assert.equal(h.store().castle("api")?.tasks[0]?.status, "running");
});

test("one running task per castle, with explicit pause and isolated workstreams", async (t) => {
  const h = setup(t);
  await h.call("gobidgroup_plan", { tasks: ["A", "B"] });
  await h.call("gobidgroup_plan", { castle: "other", tasks: ["C"] });
  await h.call("gobidgroup_mark", { task: "T01", status: "running" });
  assert.equal((await h.call("gobidgroup_mark", { task: "T02", status: "running" })).isError, true);
  await h.call("gobidgroup_mark", { castle: "other", task: "T01", status: "running" });
  assert.equal(h.store().castle("other")?.tasks[0]?.status, "running");
  await h.call("gobidgroup_mark", { task: "T01", status: "pending" });
  await h.call("gobidgroup_mark", { task: "T02", status: "running" });
  assert.equal(h.store().castle("master")?.tasks[1]?.status, "running");
  assert.equal((await h.call("gobidgroup_mark", { task: "T02", status: "done", evidence: "bun test passed" })).isError, true);
  assert.equal(h.store().castle("master")?.tasks[1]?.status, "running");
});

test("reopened and failed tasks cannot reuse old completion evidence", async (t) => {
  const h = setup(t);
  await h.call("gobidgroup_plan", { tasks: ["Implementa e verifica"] });
  await h.call("gobidgroup_mark", { task: "T01", evidence: "src/app.ts aggiornato; bun test passed" });
  await h.call("gobidgroup_mark", { task: "T01", status: "running" });
  assert.deepEqual(h.store().castle("master")?.tasks[0]?.evidence, []);
  await h.call("gobidgroup_mark", { task: "T01" });
  assert.equal(h.store().castle("master")?.tasks[0]?.status, "running");
  h.store().addEvidence("master", "T01", "bun test: nuovi casi passed");
  await h.call("gobidgroup_mark", { task: "T01", status: "running" });
  assert.equal(h.store().castle("master")?.tasks[0]?.evidence?.length, 1, "retry running keeps current evidence");
  await h.call("gobidgroup_mark", { task: "T01", status: "failed", evidence: "bun test: nuovo errore di rete" });
  await h.call("gobidgroup_mark", { task: "T01" });
  assert.equal(h.store().castle("master")?.tasks[0]?.status, "failed");
  await h.call("gobidgroup_mark", { task: "T01", evidence: "bun test: rete ripristinata, passed" });
  assert.equal(h.store().castle("master")?.tasks[0]?.status, "completed");
});

test("status reads the shared plan after resume without mutating it", async (t) => {
  const h = setup(t);
  await h.call("gobidgroup_plan", { castle: "api", tasks: ["Implementa", "Test"], after: "storage" });
  await h.call("gobidgroup_plan", { castle: "storage", tasks: ["Schema DB"] });
  h.store().addNote("api", "T02", "Riprendere dai test HTTP");
  GobidGroupPlanStore.open(h.dir, "worker").setCastle("wrong", "Wrong plan", ["Wrong task"]);
  const before = readFileSync(join(h.dir, "owner.castle.json"), "utf8");
  const result = await h.call("gobidgroup_status", {}, {
    ...h.ctx, sessionId: "worker", planStoreId: "owner", confirm: async () => { throw new Error("read-only"); },
  });
  const status = JSON.parse(result.output!);
  assert.equal(status.scope, "owner");
  assert.equal(status.summary.total, 3);
  assert.deepEqual(status.next_actions, [{ ref: "storage/T01", action: "start" }]);
  assert.deepEqual(status.tasks.find((task: { ref: string }) => task.ref === "api/T01").blocked_by,
    [{ castle: "storage", reason: "incomplete" }]);
  assert.equal(readFileSync(join(h.dir, "owner.castle.json"), "utf8"), before);
  assert.deepEqual(result.structuredContent, status);
  const detail = JSON.parse((await h.call("gobidgroup_status", { castle: "api", task: "T02" })).output!);
  assert.deepEqual(detail.tasks[0].notes, ["Riprendere dai test HTTP"]);
});

test("status distinguishes recorded completion from readiness for review", async (t) => {
  const h = setup(t);
  let status = JSON.parse((await h.call("gobidgroup_status")).output!);
  assert.equal(status.summary.ready_for_review, false);
  h.store().setCastle("master", "Legacy", ["Old work"]);
  h.store().mark("master", "T01", "completed");
  status = JSON.parse((await h.call("gobidgroup_status")).output!);
  assert.equal(status.summary.all_tasks_completed, true);
  assert.equal(status.summary.ready_for_review, false);
  assert.equal(status.summary.completed_without_evidence, 1);
  assert.equal(status.tasks.length, 0);
  h.store().addEvidence("master", "T01", "src/old.ts controllato; bun test passed");
  status = JSON.parse((await h.call("gobidgroup_status", { include_completed: true })).output!);
  assert.equal(status.summary.ready_for_review, true);
  assert.equal(status.tasks.length, 1);
});

test("status pages long dossiers without losing tasks or flooding context", async (t) => {
  const h = setup(t);
  h.store().setCastle("master", "Long work", Array.from({ length: 16 }, (_, i) => `Task ${i}`));
  for (const task of h.store().castle("master")!.tasks) {
    for (let i = 0; i < 4; i++) h.store().addNote("master", task.id, `Note ${i}: ` + "x".repeat(1500));
  }
  const refs = new Set<string>();
  let offset: number | null = 0;
  do {
    const result = await h.call("gobidgroup_status", { offset, limit: 50 });
    assert.ok(result.output!.length < 16_000);
    const status = JSON.parse(result.output!);
    for (const row of status.tasks) {
      assert.ok(!refs.has(row.ref));
      assert.equal(row.detail_truncated, true);
      refs.add(row.ref);
    }
    assert.ok(status.next_offset === null || status.next_offset > offset!);
    offset = status.next_offset;
  } while (offset !== null);
  assert.equal(refs.size, 16);
  assert.equal((await h.call("gobidgroup_status", { limit: NaN })).isError, true);
  assert.equal((await h.call("gobidgroup_status", { task: "T01" })).isError, true);
});

test("unreadable plans are reported and cannot be overwritten by plan tools", async (t) => {
  const h = setup(t);
  const file = join(h.dir, "owner.castle.json");
  for (const raw of ["{broken", '{"castles":[{"slug":"master","tasks":[{}]}]}']) {
    writeFileSync(file, raw);
    assert.equal((await h.call("gobidgroup_status")).isError, true);
    await assert.rejects(h.call("gobidgroup_plan", { tasks: ["New"], replace: true }), /illeggibile/);
    assert.equal(readFileSync(file, "utf8"), raw);
  }
});

test("standard CLI and chat host expose work primitives while preserving discovery and exclusions", async (t) => {
  const h = setup(t);
  for (const profile of [undefined, "chat"]) {
    const registry = createToolRegistry({ TALOS_HOST_PROFILE: profile, TALOS_TOOL_PROFILE: "standard" });
    for (const name of ["gobidgroup_status", "gobidgroup_plan", "gobidgroup_mark", "ask_user", "bash_output", "recall", "run_program", "tool_search"]) {
      assert.ok(registry.defs().some((tool) => tool.name === name), `${profile ?? "CLI"}: ${name}`);
    }
    for (const name of ["web_fetch", "work_queue", "user_profile", "image_generate"]) {
      assert.ok(registry.catalog().some((tool) => tool.name === name));
    }
    const excluded = createToolRegistry({ TALOS_HOST_PROFILE: profile, TALOS_EXCLUDE_TOOLS: "gobidgroup_status,ask_user" });
    assert.equal(excluded.get("gobidgroup_status"), undefined);
    assert.equal(excluded.get("ask_user"), undefined);
  }
  const found = await h.call("tool_search", { names: ["work_queue"] }, { ...h.ctx, tools: h.registry });
  assert.match(found.output!, /work_queue/);
  assert.ok(h.registry.catalog().some((tool) => tool.name === "work_queue"), "compact discovery keeps the surface stable");
});

test("tool inventory remains accessible beyond the first 200 entries", async () => {
  const tools = new ToolRegistry();
  for (let i = 0; i < 205; i++) tools.register({ name: `tool_${i}`, description: "Example", schema: { type: "object" }, handler: async () => "ok" }, true);
  const ctx: ToolContext = { cwd: ".", signal: new AbortController().signal, confirm: async () => true, tools };
  const first = JSON.parse(await toolListTool.handler({ limit: 200 }, ctx) as string);
  const next = JSON.parse(await toolListTool.handler({ offset: first.next_offset }, ctx) as string);
  assert.equal(first.tools.length, 200);
  assert.equal(next.tools.length, 5);
  assert.equal(new Set([...first.tools, ...next.tools]).size, 205);
  assert.equal(next.next_offset, null);
});
