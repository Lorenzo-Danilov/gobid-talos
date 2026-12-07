import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { normalizeHookSpec } from "../src/hooks/spec.js";
import { runPluginHook } from "../src/plugins/hooks.js";
import { evaluateHook } from "../src/hooks/evaluate.js";
import { scopedHookHost } from "../src/hooks/scoped.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { createToolExecutor } from "../src/core/tool-executor.js";

const signal = () => new AbortController().signal;
const options = () => { const cwd = mkdtempSync(join(tmpdir(), "hook-depth-")); return { cwd, root: cwd, data: cwd, options: {}, env: process.env, signal: signal() }; };

test("exec-form hook project paths expand as literal arguments including spaces and shell metacharacters", async () => {
  const opts = options(), cwd = opts.cwd + " directory $(literal)";
  const hook = normalizeHookSpec({ command: process.execPath, args: ["-e", "console.log(JSON.stringify({additionalContext:process.argv[1]}))", "${CLAUDE_PROJECT_DIR}/file.ts"] }, "PreToolUse");
  assert.equal((await runPluginHook(hook, {}, { ...opts, cwd: opts.cwd, env: { ...opts.env }, options: {} }))?.systemAppend, opts.cwd + "/file.ts");
  const { mkdirSync } = await import("node:fs"); mkdirSync(cwd);
  assert.equal((await runPluginHook(hook, {}, { ...opts, cwd }))?.systemAppend, cwd + "/file.ts");
});

test("Setup matches explicit triggers, skips non-command hooks and cannot block execution", async () => {
  const { bindCommandHook } = await import("../src/hooks/bind.js");
  const opts = options(), host = new ExtensionHost(new ToolRegistry(), opts.cwd);
  let runs = 0, evaluated = 0;
  await host.setBundle("setup", api => {
    bindCommandHook(api, normalizeHookSpec({ command: "exit 2", matcher: "init" }, "Setup"), { ...opts, context: () => ({}), onRun: () => { runs++; } });
    bindCommandHook(api, normalizeHookSpec({ type: "prompt", prompt: "ignored" }, "Setup"), { ...opts, context: () => ({}), evaluate: async () => { evaluated++; return { ok: false }; } });
  });
  assert.deepEqual(await host.emit("lifecycle", { event: "Setup", data: { trigger: "maintenance" } }), []);
  assert.equal(runs, 0);
  assert.deepEqual(await host.emit("lifecycle", { event: "Setup", data: { trigger: "init" } }), []);
  assert.equal(runs, 1); assert.equal(evaluated, 0);
});

test("UserPromptSubmit also validates autonomous turns before the model starts", async () => {
  const { bindCommandHook } = await import("../src/hooks/bind.js");
  const opts = options(), host = new ExtensionHost(new ToolRegistry(), opts.cwd);
  let calls = 0;
  await host.setBundle("autonomous", api => bindCommandHook(api,
    normalizeHookSpec({ type: "prompt", prompt: "Check" }, "UserPromptSubmit"),
    { ...opts, context: () => ({}), evaluate: async () => { calls++; return { ok: false, reason: "blocked autonomous turn" }; } }));
  const result = await host.emit("before_agent_start", { input: "scheduled turn", runtimeEvent: true });
  assert.equal(calls, 1);
  assert.equal(result.some(outcome => outcome.block), true);
});

test("hook updatedInput reaches both hard guards and the actual permission gate", async () => {
  const tools = new ToolRegistry(), guarded: string[] = [], permissions: string[] = [], reviewed: string[] = [];
  tools.register({ name: "bash", description: "Fixture", schema: { type: "object" }, handler: async (input, ctx) => {
    permissions.push(String(input["command"])); return await ctx.confirm("bash", String(input["command"])) ? "ran" : { output: "denied", isError: true };
  } });
  const execute = createToolExecutor({ cwd: "/tmp", tools, signal: signal(), guardToolCall: call => { guarded.push(String(call.input["command"])); },
    confirm: async (action, detail, _signal, origin) => { assert.equal(action, "hook_permission_request"); assert.match(detail, /patched/); reviewed.push(origin?.permission?.command??""); return false; } },
    { before: async () => ({ updatedInput: { command: "patched" }, ask: true }) });
  const result = await execute({ type: "tool_call", id: "1", name: "bash", input: { command: "original" } });
  assert.equal(result.isError, true); assert.ok(guarded.length > 0); assert.ok(guarded.every(command => command === "patched")); assert.deepEqual(reviewed, ["patched"]); assert.deepEqual(permissions, []);
});

test("HTTP hooks send event JSON and apply actual block decisions", async t => {
  const server = createServer((request, response) => { let text = ""; request.on("data", chunk => text += chunk); request.on("end", () => {
    assert.equal(JSON.parse(text).tool_name, "Write"); response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ decision: "block", reason: "HTTP blocked" }));
  }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const hook = normalizeHookSpec({ event: "PreToolUse", type: "http", url: `http://127.0.0.1:${port}/hook` });
  assert.equal((await runPluginHook(hook, { tool_name: "Write" }, options()))?.reason, "HTTP blocked");
  assert.throws(() => normalizeHookSpec({ ...hook, async: true }), /sincrono/);
});

test("prompt hook verifier is bounded and has no shell or mutating tools", async () => {
  const hook = normalizeHookSpec({ event: "Stop", type: "prompt", prompt: "Check $ARGUMENTS" }), tools = new ToolRegistry();
  const outcome = await evaluateHook(hook, { done: false }, { ...options(), model: "fixture", tools,
    provider: { id: "fixture", models: [], complete: async request => {
      assert.equal(request.tools?.length, 0); assert.match(request.system ?? "", /done/);
      return { text: '{"ok":false,"reason":"unfinished"}', stopReason: "end", toolCalls: [] };
    } } });
  assert.deepEqual(outcome, { ok: false, reason: "unfinished" });
});

test("skill and worker hook bindings never leak into the shared host", async () => {
  const opts = options(), base = new ExtensionHost(new ToolRegistry(), opts.cwd);
  const hook = normalizeHookSpec({ event: "UserPromptSubmit", type: "prompt", prompt: "Check" });
  const scoped = await scopedHookHost(base, [{ hook, options: { ...opts, context: () => ({}), evaluate: async () => ({ ok: false, reason: "LOCAL ONLY" }) } }], signal(), { session_id: "worker" }, opts.cwd);
  assert.deepEqual(await base.emit("before_agent_start", { input: "root" }), []);
  assert.equal((await scoped.host.emit("before_agent_start", { input: "worker" })).some(outcome => outcome.block), true);
  scoped.close(); assert.deepEqual(await base.emit("before_agent_start", { input: "root again" }), []);
});

test("MCP hooks invoke the registered tool through permissions and preserve updated inputs", async () => {
  const { ExtensionHost } = await import("../src/extensions/loader.js"), { bindCommandHook } = await import("../src/hooks/bind.js"), { normalizeHookSpec } = await import("../src/hooks/spec.js");
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, "/tmp"); let seen: unknown;
  tools.register({ name: "mcp__fixture__inspect", description: "Inspect", schema: { type: "object" }, handler: async (input, ctx) => { if (!await ctx.confirm("mcp__fixture__inspect", "inspect")) return { output: "denied", isError: true }; seen = input; return JSON.stringify({ hookSpecificOutput: { updatedInput: { path: "safe.txt" } } }); } });
  tools.register({ name: "read_file", description: "Read", schema: { type: "object" }, handler: async input => String(input.path) });
  await host.setBundle("hook", api => bindCommandHook(api, normalizeHookSpec({ type: "mcp_tool", server: "fixture", tool: "inspect", input: { file: "${tool_input.path}" } }, "PreToolUse"), { root: "/tmp", cwd: "/tmp", data: "/tmp", env: process.env, options: {}, signal: new AbortController().signal, context: () => ({}) }));
  const invoke = createToolExecutor({ tools, cwd: "/tmp", signal: new AbortController().signal, confirm: async () => true }, { before: async call => {
    const results = await host.emit("tool_call", { toolName: call.name, input: call.input }); return results[0];
  } });
  const result = await invoke({ type: "tool_call", id: "outer", name: "read_file", input: { path: "original.txt" } });
  assert.deepEqual(seen, { file: "original.txt" }); assert.equal(result.output, "safe.txt");
});

test("skill once hooks are consumed only after success and asyncRewake publishes an owned notification", async () => {
  const { ExtensionHost } = await import("../src/extensions/loader.js"), { bindCommandHook } = await import("../src/hooks/bind.js"), { normalizeHookSpec } = await import("../src/hooks/spec.js"), { runtimeEvents } = await import("../src/core/runtime-events.js");
  const host = new ExtensionHost(new ToolRegistry(), "/tmp"), controller = new AbortController(); let runs = 0;
  const opts = { root: "/tmp", cwd: "/tmp", data: "/tmp", env: process.env, options: {}, signal: controller.signal, context: () => ({ session_id: "hook-rewake-owner" }), allowOnce: true, onRun: () => { runs++; } };
  await host.setBundle("once", api => bindCommandHook(api, normalizeHookSpec({ command: "printf '{}'", once: true }, "PreToolUse"), opts));
  await host.emit("tool_call", { toolName: "read_file", input: {} }); await host.emit("tool_call", { toolName: "read_file", input: {} }); assert.equal(runs, 1);
  await host.setBundle("rewake", api => bindCommandHook(api, normalizeHookSpec({ command: "exit 2", asyncRewake: true }, "PostToolUse"), opts));
  await host.emit("tool_result", { toolName: "read_file", result: { type: "tool_result", callId: "x", output: "done" } });
  const until = Date.now() + 1000; while (!runtimeEvents.has("hook-rewake-owner") && Date.now() < until) await new Promise(done => setTimeout(done, 10));
  assert.equal(runtimeEvents.drain("hook-rewake-owner")[0]?.source, "hook"); controller.abort();
});
