import { test } from "node:test";
import assert from "node:assert/strict";
import { workerConfirmation } from "../src/core/worker-permissions.js";
import type { TalosPermMode } from "../src/core/config.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { prepareAgentRuntime } from "../src/core/agent-runtime.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { existsSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("agent memory persists across conversations, distinguishes scopes and isolates projects", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "agent-memory-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0" };
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const context = { cwd, env, signal: new AbortController().signal, confirm: async () => false };
  const prepare = async (scope: "user" | "project" | "local", project = cwd, roomStoreId = "one", name = "reviewer") => {
    const runtime = await prepareAgentRuntime({ memory: scope }, name, { ...harness.config, cwd: project, roomStoreId }, harness.tools, [], context);
    runtime.close(); return runtime.config.memoryDir;
  };
  assert.equal(await prepare("local"), await prepare("local", cwd, "another-session"));
  assert.notEqual(await prepare("local"), await prepare("local", join(cwd, "other-project")));
  assert.notEqual(await prepare("local"), await prepare("project"));
  assert.equal(await prepare("user"), await prepare("user", join(cwd, "other-project")));
  assert.notEqual(await prepare("user", cwd, "one", "plugin:reviewer"), await prepare("user", cwd, "one", "plugin-reviewer"));
});

test("agent preload deduplicates skills, skips model-disabled skills and reports unavailable ones", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "agent-preload-")), harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0" } });
  t.after(() => harness.dispose?.());
  const skill = { name: "audit", description: "Audit", body: "UNIQUE AUDIT CONTENT", path: join(cwd, "SKILL.md"), disableModelInvocation: false, allowedTools: null };
  const warnings: string[] = [];
  const runtime = await prepareAgentRuntime({ skills: ["audit", "audit", "disabled", "missing"] }, "reviewer", harness.config, harness.tools,
    [skill, { ...skill, name: "disabled", body: "NEVER PRELOAD", disableModelInvocation: true }], { cwd, signal: new AbortController().signal, confirm: async () => false }, { warn: message => warnings.push(message) });
  runtime.close();
  assert.equal(runtime.config.system.split("UNIQUE AUDIT CONTENT").length - 1, 1);
  assert.doesNotMatch(runtime.config.system, /NEVER PRELOAD/); assert.equal(warnings.length, 2);
});

test("worker policy guards real writes and dynamic skill preload before effects", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "worker-policy-"));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0" };
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const config = { ...harness.config, permMode: "bypassPermissions" as const, compaction: { ...harness.config.compaction, autoCompactTokens: 100000 } };
  let parent: TalosPermMode = "bypassPermissions", questions = 0;
  const ctx = { cwd, env, tools: harness.tools, signal: new AbortController().signal,
    confirm: async (action: string) => { questions++; return action !== "permission_rule_ask"; } };
  const worker = await prepareAgentRuntime({ permissionMode: "normal", autoCompactWindow: 200000 }, "editor", config, harness.tools, [], ctx, { parentMode: () => parent });
  t.after(() => worker.close());
  assert.equal(worker.config.compaction.autoCompactTokens, 100000);
  const call = { type: "tool_call" as const, id: "write", name: "write_file", input: { path: "blocked.txt", content: "blocked" } };
  const result = await invokeToolCall(call, { ...ctx, confirm: worker.confirm, guardToolCall: worker.guard });
  assert.equal(result.isError, true); assert.equal(existsSync(join(cwd, "blocked.txt")), false); assert.equal(questions, 1);
  parent = "plan";
  assert.throws(() => worker.guard(call));
  const skill = { name: "dynamic", description: "Dynamic", body: "!`echo forbidden`", path: join(cwd, "SKILL.md"), disableModelInvocation: false, allowedTools: null };
  await assert.rejects(prepareAgentRuntime({ permissionMode: "acceptEdits", skills: ["dynamic"] }, "preload", config, harness.tools, [skill], ctx, { parentMode: () => parent }), /Contesto dinamico/);
  assert.equal(questions, 1);
});

test("stricter workers force a manual question even when their parent bypasses permissions", async () => {
  const actions: string[] = [], confirm = workerConfirmation({ mode: () => "normal", label: "review", signal: new AbortController().signal,
    parent: async action => { actions.push(action); return action !== "permission_rule_ask"; } });
  assert.equal(await confirm("bash", "echo x"), false); assert.deepEqual(actions, ["permission_rule_ask"]);
});
test("worker acceptEdits approves only edits while mandatory confirmations and dontAsk remain strict", async () => {
  let mode: TalosPermMode = "acceptEdits", asked = 0;
  const confirm = workerConfirmation({ mode: () => mode, label: "editor", signal: new AbortController().signal, parent: async () => { asked++; return true; } });
  assert.equal(await confirm("write_file", "a.ts"), true); assert.equal(asked, 0);
  assert.equal(await confirm("bash", "echo x"), true); assert.equal(asked, 1);
  await confirm("hook_permission_request", "write_file"); assert.equal(asked, 2);
  mode = "dontAsk"; assert.equal(await confirm("write_file", "a.ts"), false); assert.equal(asked, 2);
});
test("bypass safe still asks for hook confirmations, bypass risk accepts them; rules and sandbox escapes always ask", async () => {
  let asked = 0, level: "safe" | "risk" | undefined;
  const confirm = workerConfirmation({ mode: () => "bypassPermissions", bypassLevel: () => level, label: "deploy", signal: new AbortController().signal, parent: async () => { asked++; return true; } });
  assert.equal(await confirm("bash", "ls"), true); assert.equal(asked, 0);
  await confirm("hook_permission_request", "bash\ndeploy"); assert.equal(asked, 1);
  level = "safe"; await confirm("hook_permission_request", "bash\ndeploy"); assert.equal(asked, 2);
  level = "risk"; assert.equal(await confirm("hook_permission_request", "bash\ndeploy"), true); assert.equal(asked, 2);
  await confirm("permission_rule_ask", "bash"); await confirm("sandbox_escape", "bash"); assert.equal(asked, 4);
});
test("a parent mode change invalidates a pending worker approval and automatic review", async () => {
  let mode: TalosPermMode = "normal";
  const confirm = workerConfirmation({ mode: () => mode, label: "worker", signal: new AbortController().signal, parent: async () => { mode = "plan"; return true; } });
  assert.equal(await confirm("write_file", "a.ts"), false);
  mode = "auto"; let questions = 0;
  const reviewed = workerConfirmation({ mode: () => mode, label: "worker", signal: new AbortController().signal, parent: async () => { questions++; return true; }, review: async () => { mode = "dontAsk"; return { decision: "allow", reason: "allowed before policy change" }; } });
  assert.equal(await reviewed("bash", "echo x"), false); assert.equal(questions, 0);
});

test("runtime worker mode updates affect guards and pending consent without changing the parent", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "worker-mode-live-"));
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0" } });
  t.after(() => harness.dispose?.());
  let parentMode: TalosPermMode = "bypassPermissions";
  let resolveConsent!: (answer: boolean) => void;
  const runtime = await prepareAgentRuntime({ permissionMode: "normal" }, "reviewer", harness.config, harness.tools.scoped({}), [], {
    cwd, signal: new AbortController().signal, confirm: () => new Promise(resolve => { resolveConsent = resolve; }),
  }, { parentMode: () => parentMode });
  t.after(() => runtime.close());
  const pending = runtime.confirm("bash", "echo approved", new AbortController().signal);
  runtime.setPermissionMode("dontAsk");
  resolveConsent(true);
  assert.equal(await pending, false);
  assert.equal(runtime.config.permMode, "dontAsk");
  assert.equal(parentMode, "bypassPermissions");
  runtime.setPermissionMode("acceptEdits");
  assert.equal(await runtime.confirm("write_file", "file.txt", new AbortController().signal), true);
  runtime.setPermissionMode("plan");
  assert.throws(() => runtime.guard({ type: "tool_call", id: "blocked", name: "write_file", input: { path: "file.txt", content: "blocked" } }), /Plan/);
  parentMode = "plan";
  runtime.setPermissionMode("bypassPermissions");
  assert.equal(runtime.config.permMode, "plan");
  assert.equal(await runtime.confirm("write_file", "file.txt", new AbortController().signal), false);
});

test("denyInsteadOfPrompting rifiuta senza chiedere al genitore ma lascia passare cio' che la modalita' approva", async () => {
  let asked = 0;
  const parent = async () => { asked++; return true; };
  const make = (mode: TalosPermMode, deny: boolean) => workerConfirmation({ mode: () => mode, parent, signal: new AbortController().signal, label: "w", denyInsteadOfPrompting: () => deny });
  assert.equal(await make("normal", true)("bash", "rm -rf x"), false);
  assert.equal(asked, 0);
  assert.equal(await make("acceptEdits", true)("edit_file", "a.ts"), true);
  assert.equal(await make("normal", false)("bash", "ls"), true);
  assert.equal(asked, 1);
});
