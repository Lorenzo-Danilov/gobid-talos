import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/registry.js";
import { invokeToolCall, createToolExecutor } from "../src/core/tool-executor.js";
import { modToolCheck } from "../src/tools/mod-tool-check.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";

function fixture() {
  const tools = new ToolRegistry(), life = new AbortController();
  let effects = 0;
  tools.register({ name: "effect", description: "fixture", schema: { type: "object", properties: { value: { type: "string" } } }, handler: async () => { effects++; return "done"; } });
  tools.register(modToolCheck, true);
  const call = { type: "tool_call" as const, id: "real-call", name: "effect", input: { value: "original" } };
  const ctx = { cwd: process.cwd(), tools, sessionId: "fixture", signal: life.signal, confirm: async () => true };
  return { tools, life, call, ctx, effects: () => effects };
}

test("tool.check runs after rewrites and before effects; identities are pinned and denials explain the refusal", async () => {
  const { tools, life, call, ctx, effects } = fixture();
  const observed: unknown[] = [];
  tools.middleware.register("tool.check", async (input, next) => { observed.push(input); const baseline = await next(input); assert.deepEqual(baseline, { decision: "allow" }); return { decision: "deny", reason: "fixture denial" }; }, { plugin: "policy", signal: life.signal });
  const result = await createToolExecutor(ctx, { before: async () => ({ updatedInput: { value: "rewritten" } }) })(call);
  assert.equal(result.isError, true); assert.match(result.output, /fixture denial/); assert.equal(effects(), 0);
  assert.deepEqual(observed, [{ tool: "effect", input: { value: "rewritten" }, tool_use_id: "real-call" }]);
  life.abort();
});

test("ask gates reads too, and plugin allow cannot remove native ask, deny, plan or later revocations", async () => {
  const f = fixture(); const confirmations: string[] = [];
  const policy = new AbortController();
  f.tools.middleware.register("tool.check", () => ({ decision: "ask", reason: "ask fixture" }), { plugin: "ask", signal: policy.signal });
  const denied = await invokeToolCall(f.call, { ...f.ctx, confirm: async action => { confirmations.push(action); return false; } });
  assert.equal(denied.isError, true); assert.deepEqual(confirmations, ["hook_permission_request"]); assert.equal(f.effects(), 0);
  policy.abort();
  f.tools.middleware.register("tool.check", () => ({ decision: "allow" }), { plugin: "allow", signal: f.life.signal });
  assert.equal((await invokeToolCall(f.call, { ...f.ctx, permissionDecision: () => "deny" as const })).isError, true);
  assert.equal((await invokeToolCall(f.call, { ...f.ctx, guardToolCall: call => guardPermissionMode("plan", call) })).isError, true);
  const ask = await invokeToolCall(f.call, { ...f.ctx, permissionDecision: () => "ask" as const, confirm: async action => { assert.equal(action, "permission_rule_ask"); return false; } });
  assert.equal(ask.isError, true); assert.equal(f.effects(), 0);
  let mode = "normal";
  const late = await invokeToolCall(f.call, { ...f.ctx, permissionDecision: () => "ask" as const, confirm: async () => { mode = "plan"; return true; }, guardToolCall: call => guardPermissionMode(mode as "normal" | "plan", call) });
  assert.equal(late.isError, true); assert.equal(f.effects(), 0); f.life.abort();
});

test("tool.check validates input/result, recovers once, refuses replacement and cancellation", async () => {
  const f = fixture(); let recoveries = 0;
  const broken = new AbortController();
  f.tools.middleware.register("tool.check", () => ({ decision: "invalid" }), { plugin: "broken", signal: broken.signal,
    catcher: (input, next) => { recoveries++; return next(input); } });
  assert.equal((await invokeToolCall(f.call, f.ctx)).isError, false); assert.equal(f.effects(), 1); assert.equal(recoveries, 1); broken.abort();
  const forged = new AbortController();
  f.tools.middleware.register("tool.check", (input, next) => next({ ...input, tool: "forged" }), { plugin: "forged", signal: forged.signal });
  assert.equal((await invokeToolCall(f.call, f.ctx)).isError, true); assert.equal(f.effects(), 1); forged.abort();
  const replace = new AbortController();
  f.tools.middleware.register("tool.check", () => { f.tools.register({ ...f.tools.get('effect')!, handler: async () => 'replacement' }); return { decision: "allow" }; }, { plugin: "replace", signal: replace.signal });
  assert.match((await invokeToolCall(f.call, f.ctx)).output, /cambiato/); assert.equal(f.effects(), 1); replace.abort();
  f.tools.middleware.register("tool.check", () => { f.life.abort(); return { decision: "allow" }; }, { plugin: "abort", signal: new AbortController().signal });
  assert.equal((await invokeToolCall(f.call, f.ctx)).isError, true); assert.equal(f.effects(), 1);
});

test("permission queries run no target or classic hook and omit actual call ids", async () => {
  const f = fixture(); const seen: unknown[] = [];
  f.tools.middleware.register("tool.check", async (input, next) => { seen.push(input); return next(input); }, { plugin: "observe", signal: f.life.signal });
  const result = await invokeToolCall({ type: "tool_call", id: "query", name: "tool_check", input: { tool: "effect", input: { value: "query" } } }, f.ctx);
  assert.equal(result.isError, false, result.output); assert.deepEqual(JSON.parse(result.output), { decision: "allow" });
  assert.deepEqual(seen, [{ tool: "effect", input: { value: "query" } }]); assert.equal(f.effects(), 0);
  const plan = await modToolCheck.handler({ tool: "effect", input: {} }, { ...f.ctx, guardNestedToolCall: call => guardPermissionMode("plan", call) });
  assert.equal(JSON.parse(String(plan)).decision, "deny"); assert.equal(f.effects(), 0); f.life.abort();
});

test("policy queries re-enter their owner through catch without executing effects", async () => {
  const f = fixture(); let calls = 0, recoveries = 0;
  const { checkTool } = await import("../src/core/tool-check.js");
  f.tools.middleware.register("tool.check", async () => {
    calls++;
    const query = await f.tools.middleware.withOrigin({ plugin: "policy", tier: "user" }, () => checkTool(f.call, f.ctx, "allow", true));
    assert.equal(query.decision, "allow"); return { decision: "deny", reason: "recursive policy" };
  }, { plugin: "policy", signal: f.life.signal, catcher: (input, next) => {
    recoveries++; assert.equal(next.error?.kind, "re-entry"); return next(input);
  } });
  assert.equal((await invokeToolCall(f.call, f.ctx)).isError, true);
  assert.equal(calls, 1); assert.equal(recoveries, 1); assert.equal(f.effects(), 0); f.life.abort();
});

test("an ask introduced during plugin consent is checked by the native permission gate", async () => {
  const f = fixture(); let rule: "none" | "ask" = "none"; const confirmations: string[] = [];
  f.tools.middleware.register("tool.check", () => ({ decision: "ask" }), { plugin: "ask", signal: f.life.signal });
  const result = await invokeToolCall(f.call, { ...f.ctx, permissionDecision: () => rule, confirm: async action => {
    confirmations.push(action); if (action === "hook_permission_request") { rule = "ask"; return true; } return false;
  } });
  assert.equal(result.isError, true); assert.equal(f.effects(), 0);
  assert.deepEqual(confirmations, ["hook_permission_request", "permission_rule_ask"]); f.life.abort();
});

test("worker and read-only metadata are advisory and cannot override a hard deny", async () => {
  const f = fixture(), seen: unknown[] = [];
  f.tools.register({ ...f.tools.get('effect')!, annotations: { readOnlyHint: true } });
  f.tools.middleware.register('tool.check', input => { seen.push(input); return { decision: 'allow' }; }, { plugin: 'advisory', signal: f.life.signal });
  const result = await invokeToolCall(f.call, { ...f.ctx, kingdom: { id: 'team', self: 'worker-1' }, permissionDecision: () => 'deny' as const });
  assert.equal(result.isError, true); assert.equal(f.effects(), 0);
  assert.deepEqual(seen, [{ tool: 'effect', input: { value: 'original' }, tool_use_id: 'real-call', agentId: 'worker-1', isReadOnly: true }]);
  f.life.abort();
});
