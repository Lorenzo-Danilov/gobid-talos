import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootstrap, type Harness } from "../src/core/bootstrap.js";
import { HookRuntime } from "../src/hooks/runtime.js";
import { normalizeHook } from "../src/hooks/definition.js";
import { hooksPath, saveHook, readHooks } from "../src/hooks/store.js";
import { resourcesRequiringTrust } from "../src/core/trust.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { protocolCatalog } from "../src/tools/protocol-catalog.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";
import { loadAgentTypes } from "../src/core/agent-types.js";
import { runTurn } from "../src/core/agent.js";
import type { AgentEvent, ToolHandlerOutput } from "../src/core/types.js";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), "talos-hooks-test-")), env = { ...process.env, HOME: cwd, USERPROFILE: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0" };
  return { cwd, env };
}
async function call(harness: Harness, name: string, input: Record<string, unknown>, allow = true) {
  const output = await harness.tools.get(name)!.handler(input, { cwd: harness.config.cwd, env: harness.env, signal: new AbortController().signal, confirm: async () => allow }) as ToolHandlerOutput;
  return { error: output.isError === true, data: output.structuredContent ?? JSON.parse(output.output!) };
}
const exec = (id: string, event = "PreToolUse", code = "process.exit(0)", extras: Record<string, unknown> = {}) => ({ id, event, command: process.execPath, args: ["-e", code], ...extras });

test("TeammateIdle blocks actual completion, resumes with feedback and stops after three objections", async t => {
  const { cwd, env } = setup(), harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  let models = 0;
  const provider = { id: "fixture", models: [], complete: async () => { models++; return { text: "Done", stopReason: "end" as const, toolCalls: [] }; } };
  const deps = { ...harness.deps(async () => true), provider, kingdom: { id: "team", self: "worker", isolated: true, peers: [] } };
  await call(harness, "hook_create", exec("idle-guard", "TeammateIdle", "console.error('Check work before going idle');process.exit(2)"));
  const events: AgentEvent[] = [];
  await runTurn(deps, "Do work", event => events.push(event), new AbortController().signal);
  assert.equal(models, 3); assert.equal(events.some(event => event.type === "done"), false);
  assert.ok(events.some(event => event.type === "error" && event.message.includes("TeammateIdle")));
  await call(harness, "hook_manage", { id: "idle-guard", action: "remove" });
  const marker = join(cwd, "checked");
  await call(harness, "hook_create", exec("idle-once", "TeammateIdle", `const fs=require('node:fs');if(!fs.existsSync(${JSON.stringify(marker)})){fs.writeFileSync(${JSON.stringify(marker)},'checked');process.exit(2)}`));
  models = 0; events.length = 0;
  await runTurn(deps, "Do work again", event => events.push(event), new AbortController().signal);
  assert.equal(models, 2); assert.equal(events.filter(event => event.type === "done").length, 1);
});

test("user skill hooks inspect the original command and block before dynamic context or model calls", async t => {
  const { cwd, env } = setup(), harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  let commands = 0, models = 0;
  harness.tools.register({ name: "bash", description: "Dynamic fixture", schema: { type: "object" }, handler: async () => { commands++; return "dynamic"; } }, true);
  const provider = { id: "fixture", models: [], complete: async () => { models++; return { text: "Done", stopReason: "end" as const, toolCalls: [] }; } };
  const skill = { name: "deploy", description: "Deploy", body: "!`echo dynamic`", path: join(cwd, "SKILL.md"), disableModelInvocation: false, allowedTools: null };
  const deps = { ...harness.deps(async () => true), provider, skill: { definition: skill, args: "staging", origin: "user" as const, originalPrompt: "/deploy staging" } };
  for (const event of ["UserPromptSubmit", "UserPromptExpansion"]) {
    await call(harness, "hook_create", exec("deny-expansion", event, "let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{const e=JSON.parse(s);if(e.prompt==='/deploy staging'){console.error('original command blocked');process.exit(2)}})"));
    await assert.rejects(runTurn(deps, "rendered content", () => {}, new AbortController().signal), /original command blocked/);
    assert.equal(commands, 0); assert.equal(models, 0);
    await call(harness, "hook_manage", { id: "deny-expansion", action: "remove" });
  }
});

test("init-only runs explicit Setup and SessionStart in the actual CLI and exits without a model", () => {
  const { cwd, env } = setup(), setupMarker = join(cwd, "setup.txt"), sessionMarker = join(cwd, "session.txt");
  saveHook(env, cwd, "user", normalizeHook(exec("initialize", "Setup", `require('node:fs').writeFileSync(${JSON.stringify(setupMarker)},'initialized')`, { matcher: "init" })));
  saveHook(env, cwd, "user", normalizeHook(exec("start", "SessionStart", `require('node:fs').writeFileSync(${JSON.stringify(sessionMarker)},'started')`)));
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("../src/index.ts", import.meta.url)), "--init-only", "--cwd", cwd, "--no-approve"], { env, encoding: "utf8", timeout: 15000 });
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout, "");
  assert.equal(readFileSync(setupMarker, "utf8"), "initialized"); assert.equal(readFileSync(sessionMarker, "utf8"), "started");
});

test("TaskCreated blocks the plan handler before any task is created", async t => {
  const { cwd, env } = setup(), harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  await call(harness, "hook_create", exec("deny-task", "TaskCreated", "process.exit(2)"));
  let mutations = 0, turns = 0;
  harness.tools.register({ name: "gobidgroup_plan", description: "Fixture plan", schema: { type: "object" }, handler: async () => { mutations++; return "created"; } }, true);
  const provider = { id: "fixture", models: [], complete: async () => ++turns === 1
    ? { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "plan", name: "gobidgroup_plan", input: { goal: "test" } }] }
    : { text: "Plan blocked", stopReason: "end" as const, toolCalls: [] } };
  await runTurn({ ...harness.deps(async () => true), provider }, "Create plan", () => {}, new AbortController().signal);
  assert.equal(mutations, 0);
  assert.equal(harness.hooks.inventory().find(entry => entry.hook.id === "deny-task")?.lastRun?.blocked, true);
  assert.throws(() => normalizeHook(exec("async-task", "TaskCreated", "", { async: true })));
});

test("hook definitions validate before saving and preserve invalid configuration", () => {
  const { cwd, env } = setup();
  for (const input of [{ id: "../bad" }, { event: "Unknown" }, { matcher: "[" }, { args: [42] }, { timeout: 121 }, { env: { KEY: 42 } }]) assert.throws(() => normalizeHook({ ...exec("example"), ...input }));
  const hook = normalizeHook(exec("example", "PreToolUse", "process.exit(0)", { matcher: "*" }));
  assert.equal(hook.matcher, ""); saveHook(env, cwd, "user", hook);
  assert.equal(statSync(hooksPath(env, cwd, "user")).mode & 0o777, 0o600);
  assert.throws(() => saveHook(env, cwd, "user", hook), /già presente/);
  const file = hooksPath(env, cwd, "user"); writeFileSync(file, '{"hooks":"invalid","keep":true}');
  assert.throws(() => readHooks(env, cwd, "user")); assert.throws(() => saveHook(env, cwd, "user", hook));
  assert.equal(readFileSync(file, "utf8"), '{"hooks":"invalid","keep":true}');
});

test("model hook creation uses permissions, activates matching aliases and applies lifecycle changes", async t => {
  const { cwd, env } = setup(), harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const input = exec("guard-bash", "PreToolUse", "console.error('Blocked by test');process.exit(2)", { matcher: "Bash", env: { PRIVATE_VALUE: "private-env-fixture" } });
  assert.equal((await call(harness, "hook_create", input, false)).error, true); assert.equal(existsSync(hooksPath(env, cwd, "project")), false);
  const created = await call(harness, "hook_create", input); assert.equal(created.error, false); assert.equal(created.data.active, true);
  assert.deepEqual(await harness.host.emit("tool_call", { toolName: "read_file", input: {} }), []);
  assert.equal((await harness.host.emit("tool_call", { toolName: "bash", input: {} }))[0]?.block, true);
  const inventory = await call(harness, "hooks_list", {}); assert.doesNotMatch(JSON.stringify(inventory), /private-env-fixture|console.error/);
  assert.equal(harness.hooks.inventory()[0]?.lastRun?.blocked, true);
  assert.equal((await call(harness, "hook_manage", { id: "guard-bash", action: "disable" }, false)).error, true);
  await call(harness, "hook_manage", { id: "guard-bash", action: "disable" }); assert.deepEqual(await harness.host.emit("tool_call", { toolName: "bash", input: {} }), []);
  await call(harness, "hook_manage", { id: "guard-bash", action: "enable" }); assert.equal((await harness.host.emit("tool_call", { toolName: "bash", input: {} }))[0]?.block, true);
  await call(harness, "hook_manage", { id: "guard-bash", action: "remove" }); assert.equal(harness.hooks.inventory().length, 0);
  assert.deepEqual(await harness.host.emit("tool_call", { toolName: "bash", input: {} }), []);
});

test("project hooks require trust and approval is tied to the approved definition", async t => {
  const { cwd, env } = setup();
  const hook = normalizeHook(exec("project-start", "SessionStart", "console.log('INITIAL_CONTEXT')")); saveHook(env, cwd, "project", hook);
  assert.ok(resourcesRequiringTrust(cwd).includes(".talos/hooks.json"));
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.()); assert.equal(harness.projectTrusted, false);
  assert.equal(harness.hooks.inventory()[0]?.requiresTrust, true); assert.deepEqual(await harness.host.emit("before_agent_start", { input: "hello" }), []);
  await call(harness, "hook_manage", { id: hook.id, action: "enable" });
  assert.match(JSON.stringify(await harness.host.emit("before_agent_start", { input: "hello" })), /INITIAL_CONTEXT/);
  saveHook(env, cwd, "project", { ...hook, description: "Changed externally" }, true); await harness.hooks.reload();
  assert.equal(harness.hooks.inventory()[0]?.active, false); assert.equal(harness.hooks.inventory()[0]?.requiresTrust, true);
});

test("SessionStart context is reused once; restart and session changes run it again", async t => {
  const { cwd, env } = setup(), marker = join(cwd, "runs");
  saveHook(env, cwd, "user", normalizeHook(exec("context", "SessionStart", `require('node:fs').appendFileSync(${JSON.stringify(marker)},'x');console.log('START_CONTEXT')`)));
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  assert.match(JSON.stringify(await harness.host.emit("before_agent_start", { input: "first" })), /START_CONTEXT/);
  await harness.host.emit("before_agent_start", { input: "second" }); assert.equal(readFileSync(marker, "utf8"), "x");
  await harness.host.emit("session_start", { reason: "resume" }); await harness.host.emit("before_agent_start", { input: "third" }); assert.equal(readFileSync(marker, "utf8"), "xx");
  await harness.hooks.reload(); await harness.host.emit("before_agent_start", { input: "fourth" }); assert.equal(readFileSync(marker, "utf8"), "xxx");
});

test("PostToolUse context preserves rich MCP content and hook allow decisions do not bypass permissions", async t => {
  const { cwd, env } = setup(), harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  await call(harness, "hook_create", exec("post-feedback", "PostToolUse", `console.log(JSON.stringify({hookSpecificOutput:{additionalContext:'CHECK_OUTPUT'}}))`, { matcher: "Read" }));
  const results = await harness.host.emit("tool_result", { toolName: "read_file", result: { type: "tool_result", callId: "read", output: "ORIGINAL", isError: false,
    content: [{ type: "text", text: "ORIGINAL" }], structuredContent: { keep: true } } });
  assert.match(results[0]?.result?.output ?? "", /CHECK_OUTPUT/); assert.deepEqual(results[0]?.result?.structuredContent, { keep: true }); assert.equal(results[0]?.result?.content?.length, 2);
  await call(harness, "hook_create", exec("allow-no-effect", "PreToolUse", `console.log(JSON.stringify({hookSpecificOutput:{permissionDecision:'allow'}}))`));
  const outcomes = await harness.host.emit("tool_call", { toolName: "write_file", input: {} }); assert.ok(outcomes.every(outcome => !outcome.block));
  const marker = join(cwd, "not-written"); let requests = 0;
  await runTurn({ config: { ...harness.config, system: "test", permMode: "normal" }, session: harness.session, tools: harness.tools, host: harness.host, env, confirm: async () => false,
    provider: { id: "test", models: [], complete: async () => ++requests === 1 ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "write", name: "write_file", input: { path: marker, content: "must not write" } }] } : { text: "Denied", stopReason: "end", toolCalls: [] } } }, "Write a file", () => {}, new AbortController().signal);
  assert.equal(existsSync(marker), false);
});

test("hook test uses stdin JSON, reports timeout and respects cancellation", async t => {
  const { cwd, env } = setup(), host = new ExtensionHost(new ToolRegistry(), cwd), runtime = new HookRuntime(host, env, cwd, true); t.after(() => runtime.close());
  const hook = normalizeHook(exec("probe", "UserPromptSubmit", `let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>console.log(JSON.stringify({hookSpecificOutput:{additionalContext:JSON.parse(s).prompt}})))`));
  saveHook(env, cwd, "user", hook); await runtime.reload();
  assert.equal((await runtime.test("user:probe", { prompt: "stdin-value" }, new AbortController().signal))?.systemAppend, "stdin-value");
  saveHook(env, cwd, "user", normalizeHook(exec("probe", "UserPromptSubmit", "setInterval(()=>{},1000)", { timeout: 1 })), true); await runtime.reload();
  assert.equal((await runtime.test("user:probe", {}, new AbortController().signal))?.block, true); assert.equal(runtime.inventory()[0]?.lastRun?.timeout, true);
  const controller = new AbortController(), pending = host.emit("before_agent_start", { input: "wait", signal: controller.signal });
  setTimeout(() => controller.abort(), 25); assert.equal((await pending)[0]?.block, true); assert.equal(runtime.inventory()[0]?.lastRun?.ok, false);
});

test("hooks are discoverable, restricted in plan/read-only agents and protected from the extension settings path", async t => {
  const { cwd, env } = setup(), harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const catalog = protocolCatalog(harness.tools); for (const capability of ["hooks.list", "hooks.create", "hooks.manage"]) assert.ok(catalog.capabilities.has(capability));
  for (const name of ["hook_create", "hook_manage"]) {
    assert.throws(() => guardPermissionMode("plan", { type: "tool_call", id: "readonly", name, input: {} }), /Plan/);
    assert.ok(loadAgentTypes(cwd, env).find(agent => agent.name === "Explore")?.tools?.deny?.includes(name));
  }
  await call(harness, "hook_create", exec("managed"));
  assert.equal((await harness.host.setEnabled("hook:project:managed", false)).ok, false);
  assert.equal((await harness.host.setOption("hook:project:managed", "value", true)).ok, false);
});

test("UserPromptSubmit blocks before the provider and hook configuration symlinks are rejected", async t => {
  const { cwd, env } = setup(), harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  await call(harness, "hook_create", exec("deny-prompt", "UserPromptSubmit", "console.error('PROMPT_BLOCKED');process.exit(2)"));
  const events: AgentEvent[] = [];
  await runTurn({ config: harness.config, session: harness.session, tools: harness.tools, host: harness.host, env, confirm: async () => true,
    provider: { id: "test", models: [], complete: async () => { assert.fail("blocked prompt must not reach provider"); } } }, "Blocked prompt", event => events.push(event), new AbortController().signal);
  assert.ok(events.some(event => event.type === "error" && event.message.includes("PROMPT_BLOCKED")));
  const other = mkdtempSync(join(tmpdir(), "hook-symlink-")); mkdirSync(join(other, ".talos")); symlinkSync(hooksPath(env, cwd, "project"), join(other, ".talos/hooks.json"));
  assert.throws(() => readHooks(env, other, "project"), /simbolic/);
});

test("SessionStart(source=compact) returns its context without replacing the startup context", async t => {
  const { cwd, env } = setup(), host = new ExtensionHost(new ToolRegistry(), cwd), runtime = new HookRuntime(host, env, cwd, true); t.after(() => runtime.close());
  saveHook(env, cwd, "user", normalizeHook(exec("ctx", "SessionStart", `let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{const p=JSON.parse(s);console.log(JSON.stringify({hookSpecificOutput:{additionalContext:p.source+':'+(p.agent_id??'main')}}))})`)));
  await runtime.reload();
  assert.match(JSON.stringify(await host.emit("before_agent_start", { input: "first" })), /startup:main/);
  const compact = await host.emit("lifecycle", { event: "SessionStart", data: { source: "compact", matcher: "compact", agent_id: "worker-a" } });
  assert.ok(compact.some(outcome => outcome?.systemAppend === "compact:worker-a"));
  assert.match(JSON.stringify(await host.emit("before_agent_start", { input: "second" })), /startup:main/);
  const other = await host.emit("lifecycle", { event: "PostCompact", data: { source: "auto" } });
  assert.ok(other.every(outcome => !outcome?.systemAppend));
});

test("Interrupt runs when the user stops a turn, even though the turn signal is already aborted", async t => {
  const { cwd, env } = setup(), harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const marker = join(cwd, "interrupt.json");
  await call(harness, "hook_create", exec("on-interrupt", "Interrupt",
    `let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{require('fs').writeFileSync(${JSON.stringify(marker)},s)})`));
  const controller = new AbortController();
  await runTurn({ config: harness.config, session: harness.session, tools: harness.tools, host: harness.host, env, confirm: async () => true,
    provider: { id: "test", models: [], complete: async () => { controller.abort(); throw Object.assign(new Error("aborted"), { name: "AbortError" }); } } },
  "Stop me", () => {}, controller.signal).catch(() => {});
  for (let i = 0; i < 100 && !existsSync(marker); i++) await new Promise(r => setTimeout(r, 30));
  const payload = JSON.parse(readFileSync(marker, "utf8")) as Record<string, unknown>;
  assert.equal(payload["hook_event_name"], "Interrupt");
  assert.equal(payload["trigger"], "user");
});
