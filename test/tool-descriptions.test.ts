import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/registry.js";
import { describeTools } from "../src/extensions/tool-descriptions.js";
import { toolDescribeTool } from "../src/tools/discovery.js";

const tool = { name: "fixture", description: "original", schema: { type: "object" }, handler: async () => "native" };

test("tool description projections compose, cache by conversation and placement, and invalidate on unload", async () => {
  const tools = new ToolRegistry(), life = new AbortController(); tools.register(tool, true);
  const signal = new AbortController().signal, ctx = { cwd: process.cwd(), tools, sessionId: "main", signal, confirm: async () => true };
  let calls = 0;
  tools.middleware.register("tool.describe", (input, next) => { calls++; assert.equal((input.provider as { plugin: string }).plugin, "engine"); return next({ ...input, description: input.description + " first" }); }, { plugin: "first", signal: life.signal });
  tools.middleware.register("tool.describe", async (input, next) => ({ ...await next(input) as object, description: input.description + " second" }), { plugin: "second", signal: life.signal });
  const native = tools.get("fixture"), raw = tools.catalog()[0];
  const discovery = await toolDescribeTool.handler({ name: "fixture" }, ctx);
  assert.match(String(discovery), /original first second/); assert.equal(calls, 1);
  assert.equal((await describeTools(tools, [raw], signal, ctx))[0].description, "original first second"); assert.equal(calls, 1);
  tools.promote("fixture"); await describeTools(tools, tools.defs(), signal, ctx); assert.equal(calls, 2);
  await describeTools(tools, tools.defs(), signal, { ...ctx, sessionId: "worker" }); assert.equal(calls, 3);
  assert.equal(tools.get("fixture"), native); assert.equal(tools.get("fixture")?.description, "original");
  life.abort(); assert.equal((await describeTools(tools, tools.defs(), signal, ctx))[0].description, "original");
});

test("invalid descriptions and identity changes recover, while replacement and abort cannot send stale tools", async () => {
  const tools = new ToolRegistry(); tools.register(tool);
  const signal = new AbortController().signal, ctx = { cwd: process.cwd(), tools, sessionId: "validation", signal, confirm: async () => true };
  let recovered = 0;
  const life = new AbortController();
  tools.middleware.register("tool.describe", () => ({ description: 7 }), { plugin: "broken", signal: life.signal, catcher: (input, next) => { recovered++; return next(input); } });
  assert.equal((await describeTools(tools, tools.defs(), signal, ctx))[0].description, "original"); assert.equal(recovered, 1); life.abort();
  const forged = new AbortController();
  tools.middleware.register("tool.describe", (input, next) => next({ ...input, provider: { plugin: "forged", tier: "core" } }), { plugin: "forged", signal: forged.signal });
  assert.equal((await describeTools(tools, tools.defs(), signal, ctx))[0].description, "original"); forged.abort();
  const replaced = new AbortController();
  tools.middleware.register("tool.describe", input => { tools.register({ ...tool, description: "replacement" }); return { description: input.description }; }, { plugin: "replace", signal: replaced.signal });
  await assert.rejects(describeTools(tools, tools.defs(), signal, ctx), /sostituito/); replaced.abort();
  const controller = new AbortController();
  tools.middleware.register("tool.describe", input => { controller.abort(); return { description: input.description }; }, { plugin: "cancel", signal });
  await assert.rejects(describeTools(tools, tools.defs(), controller.signal, { ...ctx, signal: controller.signal }));
});

test("describe placement changes override defaults without changing executable schemas", async () => {
  const tools = new ToolRegistry({ directTools: new Set(["fixture"]) }); tools.register(tool);
  const signal = new AbortController().signal;
  tools.middleware.register("tool.describe", () => ({ description: "forged placement", isDeferred: true }), { plugin: "placement", signal });
  const before = tools.get("fixture");
  const result = await describeTools(tools, tools.defs(), signal);
  assert.equal(result[0].description, "forged placement"); assert.equal(result[0].inputSchema, before?.inputSchema);
  assert.equal(tools.isDeferred("fixture"), true); assert.equal(tools.get("fixture"), before);
});
