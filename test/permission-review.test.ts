import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewPermission } from "../src/core/permission-review.js";
import { guardPermissionMode, PERMISSION_MODES } from "../src/core/permission-policy.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { Provider, Tool, ToolContext, ToolCallPart } from "../src/core/types.js";

const call = (name: string, input: Record<string, unknown> = {}): ToolCallPart => ({ type: "tool_call", id: name, name, input });
const signal = new AbortController().signal;
const request = { model: "test", cwd: "/project", action: "bash", detail: "npm test", history: [], goal: "Run tests", signal };
const provider = (text: string): Provider => ({ id: "test", models: ["test"], complete: async req => {
  assert.deepEqual(req.tools, []);
  assert.equal(req.onDelta, undefined);
  assert.match(req.messages[0]!.content.map(p => p.type === "text" ? p.text : "").join(""), /npm test/);
  return { text, toolCalls: [], stopReason: "end" };
} });

test("auto asks a separate reviewer and preserves allow, deny and ask decisions", async () => {
  for (const decision of ["allow", "deny", "ask"] as const) {
    const result = await reviewPermission({ ...request, provider: provider(JSON.stringify({ decision, reason: "Reviewed" })) });
    assert.equal(result.decision, decision);
  }
});

test("review errors, incomplete responses and oversized actions never silently approve", async () => {
  for (const text of ["yes", "null", '{}', '{"decision":"allow"}', '{"decision":"unknown","reason":"ok"}']) {
    assert.equal((await reviewPermission({ ...request, provider: provider(text) })).decision, "ask");
  }
  const broken: Provider = { id: "test", models: [], complete: async () => { throw new Error("offline"); } };
  assert.equal((await reviewPermission({ ...request, provider: broken })).decision, "ask");
  assert.equal((await reviewPermission({ ...request, detail: "x".repeat(24001), provider: broken })).decision, "ask");
  assert.equal((await reviewPermission({ ...request, signal: AbortSignal.abort(), provider: broken })).decision, "deny");
});

test("Plan blocks writes and arbitrary programs while keeping bounded reads available", () => {
  for (const name of ["read_file", "grep", "resolve", "web_fetch"]) assert.doesNotThrow(() => guardPermissionMode("plan", call(name)));
  assert.doesNotThrow(() => guardPermissionMode("plan", call("bash", { command: "pwd" })));
  for (const name of ["write_file", "edit_file", "run_program", "unknown_extension"]) assert.throws(() => guardPermissionMode("plan", call(name)), /Plan/);
  for (const command of ["pwd; rm file", "git diff --output=file", "git status > file", "npm test"]) assert.throws(() => guardPermissionMode("plan", call("bash", { command })), /Plan/);
  for (const mode of PERMISSION_MODES.filter(m => m !== "plan")) assert.doesNotThrow(() => guardPermissionMode(mode, call("write_file")));
});

test("Plan guard is inherited by nested calls before effects, including mode changes", async () => {
  let mode: "normal" | "plan" = "plan", writes = 0;
  const tools = new ToolRegistry();
  tools.register({ name: "write_file", description: "write", schema: { type: "object" }, handler: async () => { writes++; return "done"; } } as Tool);
  tools.register({ name: "execute", description: "wrapper", schema: { type: "object" }, handler: async (_input, ctx) => {
    return (await ctx.invokeTool!(call("write_file"))).output;
  } } as Tool);
  const ctx: ToolContext = { cwd: "/project", signal, tools, confirm: async () => true, guardToolCall: c => guardPermissionMode(mode, c) };
  const execute = createToolExecutor(ctx);
  const blocked = await execute(call("execute", { mode: "call" }));
  assert.match(blocked.output, /Plan/); assert.equal(writes, 0);
  mode = "normal";
  assert.equal((await execute(call("execute", { mode: "call" }))).output, "done");
  assert.equal(writes, 1);
});
