import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { normalizeHookSpec } from "../src/hooks/spec.js";
import type { ScopedHook } from "../src/hooks/scoped.js";

test("scoped SessionStart precedes raw prompt checks and dynamic skill commands, with context injected once", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "prompt-expansion-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const sequence = join(cwd, "sequence.txt"), signal = new AbortController().signal;
  const definition = (event: string, script: string): ScopedHook => ({ hook: normalizeHookSpec({ command: process.execPath, args: ["-e", script] }, event),
    options: { root: cwd, cwd, data: cwd, env, options: {}, signal, context: () => ({}) } });
  const append = (value: string) => `require('node:fs').appendFileSync(${JSON.stringify(sequence)},${JSON.stringify(value + "\n")});`;
  const bindings = [
    definition("UserPromptSubmit", append("submit") + "console.log(JSON.stringify({additionalContext:'SUBMIT_CONTEXT_ONCE'}))"),
    definition("UserPromptExpansion", append("expand") + "console.log('{}')"),
    definition("PreToolUse", append("pre") + "console.log('{}')"),
    definition("PostToolUse", append("post") + "console.log('{}')"),
    definition("SessionStart", append("start") + "console.log(JSON.stringify({additionalContext:'SESSION_CONTEXT_ONCE'}))"),
  ];
  let models = 0;
  harness.tools.register({ name: "bash", description: "Dynamic command fixture", schema: { type: "object" }, handler: async () => {
    assert.equal(readFileSync(sequence, "utf8"), "start\nsubmit\nexpand\npre\n");
    writeFileSync(sequence, "dynamic\n", { flag: "a" }); return "dynamic content";
  } }, true);
  const provider = { id: "fixture", models: [], complete: async (request: { system: string }) => {
    models++; for (const marker of ["SESSION_CONTEXT_ONCE", "SUBMIT_CONTEXT_ONCE"]) assert.equal(request.system.split(marker).length - 1, 1);
    return { text: "Done", stopReason: "end" as const, toolCalls: [] };
  } };
  const skill = { name: "inspect", description: "Inspect", body: "!`echo dynamic`", path: join(cwd, "SKILL.md"), disableModelInvocation: false, allowedTools: null };
  await runTurn({ ...harness.deps(async () => true), provider, hookBindings: bindings, skill: { definition: skill, args: "raw", origin: "user", originalPrompt: "/inspect raw" } }, "rendered", () => {}, signal);
  assert.equal(models, 1); assert.equal(readFileSync(sequence, "utf8"), "start\nsubmit\nexpand\npre\ndynamic\npost\n");
  writeFileSync(sequence, "");
  await assert.rejects(runTurn({ ...harness.deps(async () => true), provider,
    hookBindings: [definition("PreToolUse", "console.error('dynamic command blocked');process.exit(2)")],
    skill: { definition: skill, args: "raw", origin: "user", originalPrompt: "/inspect raw" } }, "rendered", () => {}, signal), /dynamic command blocked/);
  assert.equal(models, 1); assert.equal(readFileSync(sequence, "utf8"), "");
});
test("headless extension prepare cannot run before raw command hooks allow expansion", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "extension-expansion-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  let expansions = 0, models = 0;
  await harness.host.setBundle("prepared-command", api => api.registerCommand({ name: "deploy", description: "Fixture", run: async () => null,
    prepare: async args => { expansions++; return { input: "Prepared " + args }; } }));
  const provider = { id: "fixture", models: [], complete: async (request: { system: string; messages: readonly unknown[] }) => {
    models++; assert.match(JSON.stringify(request.messages), /Prepared staging/); assert.equal(request.system.split("PLUGIN_RAW_CONTEXT").length - 1, 1);
    return { text: "Done", stopReason: "end" as const, toolCalls: [] };
  } };
  const signal = new AbortController().signal, options = { root: cwd, cwd, data: cwd, env, options: {}, signal, context: () => ({}) };
  const deny = normalizeHookSpec({ command: process.execPath, args: ["-e", "console.error('prepare forbidden');process.exit(2)"] }, "UserPromptExpansion");
  await assert.rejects(runTurn({ ...harness.deps(async () => true), provider, hookBindings: [{ hook: deny, options }] }, "/deploy staging", () => {}, signal), /prepare forbidden/);
  assert.equal(expansions, 0); assert.equal(models, 0);
  const allow = normalizeHookSpec({ command: process.execPath, args: ["-e", "let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{if(JSON.parse(s).prompt!=='/deploy staging')process.exit(2);console.log(JSON.stringify({additionalContext:'PLUGIN_RAW_CONTEXT'}))})"] }, "UserPromptExpansion");
  await runTurn({ ...harness.deps(async () => true), provider, hookBindings: [{ hook: allow, options }] }, "/deploy staging", () => {}, signal);
  assert.equal(expansions, 1); assert.equal(models, 1);
});
