import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolNotices, toolNotices } from "../src/core/tool-notices.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { hookToolContext } from "../src/hooks/tool-context.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { ToolContext } from "../src/core/types.js";

test("a notice attaches to an open call, one line per plugin, and leaves with the call", () => {
  const notices = new ToolNotices();
  let changes = 0; notices.subscribe(() => { changes++; });
  assert.throws(() => notices.set("guard", "c1", "checked"), /non e' aperta/);
  notices.begin("c1");
  notices.set("guard", "c1", "checked by guard\nnow");
  notices.set("audit", "c1", "logged");
  assert.deepEqual(notices.lines("c1"), ["checked by guard now", "logged"]);
  notices.set("audit", "c1", undefined);
  assert.deepEqual(notices.lines("c1"), ["checked by guard now"]);
  notices.end("c1");
  assert.deepEqual(notices.lines("c1"), []);
  assert.equal(changes, 4);
});

test("the executor keeps a call open while its handler asks for permission", async () => {
  const tools = new ToolRegistry();
  let seen: readonly string[] = [];
  tools.register({ name: "probe", description: "probe", schema: { type: "object", properties: {} }, handler: async (_input, ctx) => {
    toolNotices.set("guard", "call-7", "checked by guard");
    await ctx.confirm("probe", "run?", ctx.signal);
    return "ok";
  } });
  const ctx = { cwd: process.cwd(), signal: new AbortController().signal, tools,
    confirm: async () => { seen = toolNotices.lines(hookToolContext.getStore()?.currentToolCall?.().id); return true; } } as unknown as ToolContext;
  const result = await createToolExecutor(ctx)({ type: "tool_call", id: "call-7", name: "probe", input: {} });
  assert.ok(!result.isError, result.output);
  assert.deepEqual(seen, ["checked by guard"]);
  assert.deepEqual(toolNotices.lines("call-7"), []);
});
