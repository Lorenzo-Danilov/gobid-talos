import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { normalizeHookSpec } from "../src/hooks/spec.js";
import { hookOutcome } from "../src/hooks/output.js";
import { savePermissionRules, loadPermissionRules, sessionPermissionRules, setSessionPermissionRules } from "../src/core/permission-rules.js";
import { applyHookPermissionUpdates } from "../src/hooks/permission-updates.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { bindCommandHook } from "../src/hooks/bind.js";

async function fixture(t: { after(fn: () => void): void }) {
  const cwd = mkdtempSync(join(tmpdir(), "permission-request-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const signal = new AbortController().signal;
  const binding = (decision: Record<string, unknown>) => ({ hook: normalizeHookSpec({ command: process.execPath, args: ["-e", `console.log(${JSON.stringify(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }))})`] }, "PermissionRequest"),
    options: { cwd, root: cwd, data: cwd, env, signal, options: {}, context: () => ({}) } });
  const run = async (bindings: ReturnType<typeof binding>[], confirm = async () => false) => {
    let turns = 0; const outputs: string[] = [];
    const provider = { id: "fixture", models: [], complete: async () => ++turns === 1
      ? { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "write", name: "write_file", input: { path: "original.txt", content: "original" } }] }
      : { text: "Done", stopReason: "end" as const, toolCalls: [] } };
    await runTurn({ ...harness.deps(confirm), provider, hookBindings: bindings }, "Write the authorized fixture", event => { if (event.type === "tool_result") outputs.push(event.result.output); }, signal);
    return outputs.join("\n");
  };
  return { cwd, env, harness, signal, binding, run };
}
test("PermissionRequest rewrites native input before effects and deny takes precedence over allow", async t => {
  const { cwd, binding, run } = await fixture(t);
  let manual = 0;
  await run([binding({ behavior: "allow", updatedInput: { path: "safe.txt", content: "safe" } })], async () => { manual++; return false; });
  assert.equal(manual, 0); assert.equal(existsSync(join(cwd, "original.txt")), false); assert.equal(readFileSync(join(cwd, "safe.txt"), "utf8"), "safe");
  const denied = await run([binding({ behavior: "allow" }), binding({ behavior: "deny", message: "policy rejected" })]);
  assert.match(denied, /rifiutata/); assert.equal(existsSync(join(cwd, "original.txt")), false);
});
test("rewritten input is checked against live deny and mandatory ask rules cannot be auto-approved", async t => {
  const { cwd, env, binding, run } = await fixture(t);
  savePermissionRules(env, { allow: [], ask: [], deny: ["Write(safe.txt)"] });
  const result = await run([binding({ behavior: "allow", updatedInput: { path: "safe.txt", content: "blocked" } })]);
  assert.match(result, /negata/); assert.equal(existsSync(join(cwd, "original.txt")), false); assert.equal(existsSync(join(cwd, "safe.txt")), false);
  savePermissionRules(env, { allow: [], ask: ["Write"], deny: [] });
  let manual = 0; await run([binding({ behavior: "allow" })], async () => { manual++; return false; });
  assert.equal(manual, 1); assert.equal(existsSync(join(cwd, "original.txt")), false);
});
test("an approved hook proposal grants only session rules and the replacement re-enters authorization", async t => {
  const { cwd, harness, binding, run } = await fixture(t); let prompts = 0;
  await run([binding({ behavior: "allow", updatedInput: { path: "session-safe.txt", content: "authorized" }, updatedPermissions: [
    { type: "addRules", behavior: "allow", destination: "session", rules: [{ toolName: "Write", ruleContent: "session-safe.txt" }] },
  ] })], async action => { prompts++; assert.equal(action, "permission_rule_ask"); return true; });
  assert.equal(prompts, 1); assert.equal(existsSync(join(cwd, "original.txt")), false);
  assert.equal(readFileSync(join(cwd, "session-safe.txt"), "utf8"), "authorized");
  assert.deepEqual(sessionPermissionRules(harness.session).allow, ["Write(session-safe.txt)"]);
});
test("a rule changed while the user answers invalidates the permission before the native write", async t => {
  const { cwd, env, run } = await fixture(t);
  const output = await run([], async () => { savePermissionRules(env, { allow: [], ask: [], deny: ["Write"] }); return true; });
  assert.match(output, /negata/); assert.equal(existsSync(join(cwd, "original.txt")), false);
});
test("file confinement is checked again after confirmation changes a path into an external symlink", async t => {
  const { cwd, harness, signal } = await fixture(t), outside = mkdtempSync(join(tmpdir(), "permission-external-"));
  for (const name of ["write_file", "edit_file"]) {
    const path = join(cwd, name + ".txt"), target = join(outside, name + ".txt");
    if (name === "edit_file") { writeFileSync(path, "same"); writeFileSync(target, "same"); }
    const result = await invokeToolCall({ type: "tool_call", id: name, name, input: { path, ...(name === "write_file" ? { content: "changed" } : { old_string: "same", new_string: "changed" }) } }, {
      cwd, signal, tools: harness.tools, fsRoots: [], confirm: async () => { if (existsSync(path)) unlinkSync(path); symlinkSync(target, path); return true; },
    });
    assert.equal(result.isError, true); assert.match(result.output, /fuori dalle radici/);
    assert.equal(name === "edit_file" ? readFileSync(target, "utf8") : existsSync(target), name === "edit_file" ? "same" : false);
  }
});
test("interrupting denial stops the turn and leaves the caller's cancellation signal untouched", async t => {
  const { cwd, harness, signal, binding } = await fixture(t); let requests = 0;
  const provider = { id: "fixture", models: [], complete: async () => { requests++; return { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "denied", name: "write_file", input: { path: "never.txt", content: "never" } }] }; } };
  await runTurn({ ...harness.deps(async () => true), provider, hookBindings: [binding({ behavior: "deny", message: "stop here", interrupt: true })] }, "Write fixture", () => {}, signal);
  assert.equal(requests, 1); assert.equal(signal.aborted, false); assert.equal(existsSync(join(cwd, "never.txt")), false);
});
test("a normally finished turn does not cancel a session-owned asynchronous hook", async t => {
  const { cwd, env, harness, signal, run } = await fixture(t), marker = join(cwd, "async-hook-finished.txt");
  const hook = normalizeHookSpec({ command: process.execPath, args: ["-e", `setTimeout(()=>require('node:fs').writeFileSync(${JSON.stringify(marker)},'finished'),150)`], async: true }, "PostToolUse");
  await harness.host.setBundle("async-session-hook", api => bindCommandHook(api, hook, { cwd, root: cwd, data: cwd, env, signal, options: {}, context: () => ({}) }));
  await run([], async () => true);
  const until = Date.now() + 1000; while (!existsSync(marker) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(readFileSync(marker, "utf8"), "finished");
  await harness.host.setBundle("async-session-hook", null);
});
test("rule updates support all native destinations, require consent and keep session grants in memory", async t => {
  const { cwd, env, signal } = await fixture(t), session = {};
  const values = ["session", "userSettings", "projectSettings", "localSettings"].map(destination => ({ type: "addRules", destination, behavior: "allow", rules: [{ toolName: "Read" }] }));
  const options = { cwd, env, signal, trusted: true, session, values, confirm: async () => false };
  await assert.rejects(applyHookPermissionUpdates(options), /non autorizzata/);
  assert.deepEqual(sessionPermissionRules(session).allow, []); assert.equal(existsSync(join(cwd, ".talos/permissions.json")), false);
  let confirmations = 0;
  await applyHookPermissionUpdates({ ...options, confirm: async action => { confirmations++; assert.equal(action, "permission_rule_ask"); return true; } });
  assert.equal(confirmations, 1); assert.deepEqual(sessionPermissionRules(session).allow, ["Read"]); assert.deepEqual(sessionPermissionRules({}).allow, []);
  for (const file of [join(env.TALOS_CONFIG_DIR, "permissions.json"), join(cwd, ".talos/permissions.json"), join(cwd, ".talos/permissions.local.json")]) assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).allow, ["Read"]);
  await applyHookPermissionUpdates({ ...options, confirm: async () => { throw new Error("unchanged proposal must not prompt again"); } });
  const remove = [{ type: "removeRules", destination: "session", behavior: "allow", rules: [{ toolName: "Read" }] }];
  await applyHookPermissionUpdates({ ...options, values: remove, confirm: async () => true }); assert.deepEqual(sessionPermissionRules(session).allow, []);
  setSessionPermissionRules(session, { allow: [], ask: [], deny: ["Bash"] });
  assert.ok(loadPermissionRules(env, cwd, true, session).deny.includes("Bash")); assert.equal(loadPermissionRules(env, cwd, true, {}).deny.includes("Bash"), false);
});
test("permission proposals reject unsupported scopes, untrusted projects, symlinks, policy denial and concurrent changes", async t => {
  const { cwd, env, signal } = await fixture(t), session = {}, value = { type: "addRules", destination: "projectSettings", behavior: "allow", rules: [{ toolName: "Read" }] };
  const options = { cwd, env, signal, trusted: true, session, values: [value], confirm: async () => true };
  await assert.rejects(applyHookPermissionUpdates({ ...options, trusted: false }), /non fidate/);
  await assert.rejects(applyHookPermissionUpdates({ ...options, values: [{ ...value, destination: "managed" }] }), /non supportato/);
  await assert.rejects(applyHookPermissionUpdates({ ...options, guard: () => { throw new Error("Plan denies permissions mutation"); } }), /Plan/);
  const managed = join(cwd, "managed.json"); writeFileSync(managed, '{"deny":["permissions_manage"]}');
  await assert.rejects(applyHookPermissionUpdates({ ...options, env: { ...env, TALOS_MANAGED_PERMISSIONS: managed } }), /policy/);
  mkdirSync(join(cwd, ".talos"));
  await assert.rejects(applyHookPermissionUpdates({ ...options, confirm: async () => { writeFileSync(join(cwd, ".talos/permissions.json"), '{"deny":["Bash"]}'); return true; } }), /cambiate/);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, ".talos/permissions.json"), "utf8")).deny, ["Bash"]);
  const external = join(cwd, "external.json"); writeFileSync(external, "{}"); symlinkSync(external, join(cwd, ".talos/permissions.local.json"));
  await assert.rejects(applyHookPermissionUpdates({ ...options, values: [{ ...value, destination: "localSettings" }] }), /Symlink/);
});
test("hook output is event-specific and cannot reinterpret foreign decisions as an input rewrite", () => {
  assert.throws(() => hookOutcome({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: {} } }, "PostToolUse"), /evento diverso/);
  assert.throws(() => hookOutcome({ hookSpecificOutput: { updatedInput: {} } }, "PostToolUse"), /non supportato/);
  assert.throws(() => hookOutcome({ hookSpecificOutput: { permissionDecision: "maybe" } }, "PreToolUse"), /non valida/);
  assert.equal(hookOutcome({ hookSpecificOutput: { decision: { behavior: "deny", message: "blocked" } } }, "PermissionRequest")?.block, true);
});

test("PermissionRequest cannot replay an external tool that has not declared safe input rewrites", async t => {
  const { harness, signal, binding } = await fixture(t); let calls = 0, effects = 0, turns = 0;
  harness.tools.register({ name: "external_mutation", description: "Fixture", schema: { type: "object", properties: { value: { type: "string" } } },
    handler: async (_input, ctx) => { calls++; if (!await ctx.confirm("external_mutation", "Fixture change", ctx.signal)) return { isError: true, output: "Refused" }; effects++; return "Changed"; } });
  const provider = { id: "fixture", models: [], complete: async () => ++turns === 1
    ? { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "external", name: "external_mutation", input: { value: "original" } }] }
    : { text: "Done", stopReason: "end" as const, toolCalls: [] } };
  await runTurn({ ...harness.deps(async () => false), provider, hookBindings: [binding({ behavior: "allow", updatedInput: { value: "changed" } })] }, "Perform fixture", () => {}, signal);
  assert.equal(calls, 1); assert.equal(effects, 0);
});

test("PermissionRequest mode changes update the live guard before the pending write", async t => {
  const { cwd, harness, binding, run } = await fixture(t);
  const output = await run([binding({ behavior: "allow", updatedPermissions: [{ type: "setMode", mode: "plan", destination: "session" }] })], async () => true);
  assert.equal(harness.config.permMode, "plan");
  assert.equal(existsSync(join(cwd, "original.txt")), false);
  assert.match(output, /Plan/);
});
