import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { modProcessRun } from "../src/tools/mod-process.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { normalizePermissionRules, permissionDecision } from "../src/core/permission-rules.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";
import { backgroundManager } from "../src/core/background.js";

test("direct mod processes preserve argv, stdin, environment, cwd and nonzero status without a shell", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-process-")); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const nested = join(cwd, "nested"); mkdirSync(nested);
  const tools = new ToolRegistry(); tools.register(modProcessRun);
  const ctx = { cwd, tools, fsRoots: [], env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") },
    sessionId: "process-fixture", signal: new AbortController().signal, confirm: async () => true };
  const argv = [process.execPath, "-e", "let x='';process.stdin.on('data',c=>x+=c);process.stdin.on('end',()=>{console.log(JSON.stringify({cwd:process.cwd(),arg:process.argv[1],env:process.env.CUSTOM_VALUE,stdin:x}));console.error('stderr');process.exitCode=3})", "$(touch should-not-exist); literal"];
  const result = await invokeToolCall({ type: "tool_call", name: "process_run", id: "run", input: { argv, cwd: nested, env: { CUSTOM_VALUE: "private" }, stdin: "input" } }, ctx);
  assert.equal(result.isError, false, result.output);
  assert.equal(result.structuredContent?.exitCode, 3);
  assert.deepEqual(JSON.parse(String(result.structuredContent?.stdout)), { cwd: nested, arg: argv[3], env: "private", stdin: "input" });
  assert.equal(result.structuredContent?.stderr, "stderr\n");
  const invoke = (input: Record<string, unknown>, extra = {}) => invokeToolCall({ type: "tool_call", name: "process_run", id: "denied", input }, { ...ctx, ...extra });
  assert.equal((await invoke({ argv }, { confirm: async () => false })).isError, true);
  assert.equal((await invoke({ argv, cwd: "../" })).isError, true);
  assert.equal((await invoke({ argv, env: { TALOS_SANDBOX: "0" } })).isError, true);
  assert.equal((await invoke({ argv: ["git", "-c", "core.hooksPath=./hooks", "status"] })).isError, true);
  const rules = normalizePermissionRules({ deny: ["Bash"] });
  assert.equal((await invoke({ argv }, { permissionDecision: (call: Parameters<typeof permissionDecision>[1]) => permissionDecision(rules, call, cwd, {}) })).isError, true);
  assert.equal((await invoke({ argv }, { guardToolCall: (call: Parameters<typeof guardPermissionMode>[1]) => guardPermissionMode("plan", call) })).isError, true);
  let mode: "normal" | "plan" = "normal";
  const switched = await invoke({ argv }, { confirm: async () => { mode = "plan"; return true; },
    guardToolCall: (call: Parameters<typeof guardPermissionMode>[1]) => guardPermissionMode(mode, call) });
  assert.equal(switched.isError, true); assert.match(switched.output, /Plan/);
  const timeout = await invoke({ argv: [process.execPath, "-e", "setInterval(()=>{},1000)"], timeoutMs: 30 });
  assert.equal(timeout.isError, true); assert.match(timeout.output, /Timeout/);
  assert.equal(backgroundManager.snapshots(ctx.sessionId).some(task => task.status === "running"), false);
});

test("process output preserves split UTF-8 and bounds captured bytes", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-process-bytes-")); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const tools = new ToolRegistry(); tools.register(modProcessRun);
  const ctx = { cwd, tools, sessionId: "bytes-fixture", signal: new AbortController().signal, confirm: async () => true };
  const run = (script: string, extra = {}) => invokeToolCall({ type: "tool_call", name: "process_run", id: "bytes", input: { argv: [process.execPath, "-e", script] } }, { ...ctx, ...extra });
  const split = await run("const b=Buffer.from('acqua 水');process.stdout.write(b.subarray(0,b.length-1));setTimeout(()=>process.stdout.end(b.subarray(b.length-1)),40)");
  assert.equal(split.isError, false, split.output); assert.equal(split.structuredContent?.stdout, "acqua 水");
  const capped = await run("process.stdout.end('水'.repeat(400000));process.stderr.end('è'.repeat(600000))");
  assert.equal(capped.isError, false, capped.output); assert.equal(capped.structuredContent?.truncated, true);
  for (const stream of ["stdout", "stderr"]) {
    const value = String(capped.structuredContent?.[stream]);
    assert.ok(Buffer.byteLength(value) <= 1048576); assert.ok(!value.includes('\ufffd'));
  }
  let blocked = false;
  const denied = await run("require('fs').writeFileSync('must-not-exist','x')", { guardNestedToolCall: () => { blocked = true; throw Error("Nested guard denied"); } });
  assert.equal(denied.isError, true); assert.equal(blocked, true); assert.match(denied.output, /Nested guard denied/);
});


test("process cancellation stops its owned task and late permission changes prevent launch", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-process-abort-")); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const tools = new ToolRegistry(); tools.register(modProcessRun);
  const controller = new AbortController();
  const ctx = { cwd, tools, sessionId: "abort-fixture", signal: controller.signal, confirm: async () => true };
  const call = { type: "tool_call" as const, name: "process_run", id: "abort", input: { argv: [process.execPath, "-e", "setInterval(()=>{},1000)"] } };
  const pending = invokeToolCall(call, ctx);
  const timer = setTimeout(() => controller.abort(), 100); t.after(() => clearTimeout(timer));
  const result = await pending;
  assert.equal(result.isError, true); assert.match(result.output, /interrotto|abort/i);
  assert.equal(backgroundManager.snapshots(ctx.sessionId).some(task => task.status === "running"), false);
  let allowed = true;
  const denied = await invokeToolCall(call, { ...ctx, signal: new AbortController().signal,
    confirm: async () => { allowed = false; return true; }, guardNestedToolCall: () => { if (!allowed) throw Error("revoked during consent"); } });
  assert.equal(denied.isError, true); assert.match(denied.output, /revoked during consent/);
});
