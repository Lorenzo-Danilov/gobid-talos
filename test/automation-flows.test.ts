import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { acpHarnessOpener } from "../src/acp/harness-opener.js";
import { automationEnvironment } from "../src/core/automation-flows.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { managedConnectorDecision } from "../src/core/connector-policy.js";
import { managedPolicy, permittedMode, permittedModel } from "../src/core/managed-policy.js";
import { loadPermissionRules, permissionDecision } from "../src/core/permission-rules.js";
import { strictestPolicy } from "../src/core/policy-merge.js";
import { useRegistryReader, type RegistryAnswer } from "../src/core/registry-policy.js";
import { budgetLimits } from "../src/core/run-budget.js";
import { sandboxPolicy } from "../src/core/sandbox.js";
import type { ToolContext } from "../src/core/types.js";
import { managedHooks } from "../src/hooks/store.js";

function fixture(t: TestContext, policy: unknown, flow?: string) {
  const root = mkdtempSync(join(tmpdir(), "automation-flows-")), config = join(root, "config"), cwd = join(root, "project"), file = join(root, "managed.json");
  mkdirSync(config); mkdirSync(cwd); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(file, JSON.stringify(policy));
  const env: NodeJS.ProcessEnv = { HOME: root, PATH: process.env["PATH"], TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: file, OPENAI_API_KEY: "fixture", TALOS_NO_OAUTH: "1", TALOS_OFFLINE: "1",
    ...(flow ? { TALOS_AUTOMATION_FLOW: flow } : {}) };
  return { root, config, cwd, env };
}

const bash = (command: string) => ({ type: "tool_call" as const, id: "c", name: "bash", input: { command } });
const hook = { event: "PreToolUse", command: process.execPath, args: ["-e", "process.exit(0)"] };

test("a flow adds its rules only to the application that declares it", t => {
  const policy = { allowedModels: ["openai/*"], limits: { costUsd: 5 }, automationFlows: { "schede-beni": {
    description: "Scrive le schede dei beni", allowedModels: ["openai/gpt-5*"], permissionModes: ["dontAsk"], limits: { costUsd: 1, turns: 8 }, hooks: { traccia: hook },
    permissions: { deny: ["Bash(git push *)"], allow: ["Bash(npm test)"] }, sandbox: { enabled: true, deniedDomains: ["example.net"] } } } };
  const { env, cwd } = fixture(t, policy), app = { ...env, TALOS_AUTOMATION_FLOW: "schede-beni" };
  assert.equal(permittedModel(env, "openai/o9"), true); assert.equal(permittedModel(app, "openai/o9"), false); assert.equal(permittedModel(app, "openai/gpt-5.5"), true);
  assert.equal(permittedMode(env, "auto"), "auto"); assert.equal(permittedMode(app, "auto"), "normal");
  assert.deepEqual(budgetLimits(env), { costUsd: 5 }); assert.deepEqual(budgetLimits(app), { costUsd: 1, turns: 8 });
  assert.deepEqual([managedHooks(env).length, managedHooks(app).length], [0, 1]);
  assert.equal(sandboxPolicy(app).enabled, true); assert.deepEqual(sandboxPolicy(app).deniedDomains, ["example.net"]);
  const decide = (chosen: NodeJS.ProcessEnv, command: string) => permissionDecision(loadPermissionRules(chosen, cwd), bash(command), cwd, chosen);
  assert.deepEqual([decide(env, "git push origin main"), decide(app, "git push origin main"), decide(app, "npm test")], ["none", "deny", "allow"]);
});

test("a flow can never loosen the general rules", t => {
  const { env, cwd } = fixture(t, { allowedModels: ["openai/gpt-5*"], deniedModels: ["openai/*-pro"], permissionModes: [], maxEffort: "low", limits: { costUsd: 1 },
    permissions: { deny: ["Bash(rm *)"] }, sandbox: { enabled: true, network: false },
    automationFlows: { largo: { allowedModels: ["*"], deniedModels: [], permissionModes: ["bypassPermissions"], maxEffort: "max", limits: { costUsd: 100 },
      permissions: { allow: ["Bash"] }, sandbox: { enabled: false, network: true } } } }, "largo");
  assert.equal(permittedModel(env, "anthropic/claude"), false); assert.equal(permittedModel(env, "openai/gpt-5-pro"), false);
  assert.equal(permittedMode(env, "bypassPermissions"), "normal"); assert.equal(managedPolicy(env).maxEffort, "low");
  assert.deepEqual(budgetLimits(env), { costUsd: 1 });
  assert.deepEqual([sandboxPolicy(env).enabled, sandboxPolicy(env).network], [true, false]);
  assert.equal(permissionDecision(loadPermissionRules(env, cwd), bash("rm -r x"), cwd, env), "deny");
});

test("an unknown flow and a wrong field stop Talos and say what to check", t => {
  assert.throws(() => managedPolicy(fixture(t, { automationFlows: { uno: {} } }, "due").env), /flusso di automazione due non è nelle regole/);
  assert.throws(() => managedPolicy(fixture(t, {}, "constructor").env), /constructor non è nelle regole/);
  assert.throws(() => managedPolicy({ HOME: "/nowhere", TALOS_AUTOMATION_FLOW: "uno" }), /uno non è nelle regole/);
  const broken: readonly (readonly [unknown, RegExp])[] = [[[], /automationFlows/], [{ "Nome sbagliato": {} }, /Nome sbagliato/], [{ uno: { limit: {} } }, /uno\.limit/], [{ uno: { automationFlows: {} } }, /uno\.automationFlows/],
    [{ uno: { limits: { costUsd: 0 } } }, /flusso uno.*limits\.costUsd/], [{ uno: { description: 1 } }, /description/], [{ uno: { permissions: [] } }, /permissions/]];
  for (const [automationFlows, message] of broken) assert.throws(() => managedPolicy(fixture(t, { automationFlows }).env), message);
});

test("flows with the same name in two files add up", () => {
  const base = { hooks: {}, managedRulesOnly: false, managedHooksOnly: false };
  const flow = (costUsd: number, source: string) => ({ policy: { ...base, limits: { costUsd } }, permissions: [{ source, permissions: {} }] });
  const merged = strictestPolicy({ ...base, automationFlows: { a: flow(3, "x"), b: flow(1, "x") } }, { ...base, automationFlows: { a: flow(2, "y"), c: flow(4, "y") } }).automationFlows!;
  assert.deepEqual(Object.keys(merged).sort(), ["a", "b", "c"]);
  assert.equal(merged["a"]!.policy.limits?.costUsd, 2);
  assert.deepEqual(merged["a"]!.permissions.map(item => item.source).sort(), ["x", "y"]);
});

test("with company rules only, a flow from a file the user chose cannot allow actions or add hooks", t => {
  const { env, cwd } = fixture(t, { automationFlows: { uno: { hooks: { mio: hook }, permissions: { allow: ["Bash(make)"], deny: ["Bash(rm *)"] } } } }, "uno");
  const settings = { allowManagedPermissionRulesOnly: true, allowManagedHooksOnly: true, automationFlows: { uno: { permissions: { allow: ["Bash(npm test)"] } } } };
  const answer = (key: string): RegistryAnswer => ({ kind: "key", keys: key.endsWith("Policies") ? ["GobidGroup"] : key.endsWith("GobidGroup") ? ["Talos"] : [],
    values: new Map(key.endsWith("Talos") ? [["settings", { type: "REG_SZ", data: JSON.stringify(settings) }]] : []) });
  t.after(useRegistryReader({ platform: "win32", read: answer }));
  const rules = loadPermissionRules(env, cwd);
  assert.deepEqual(rules.allow, ["Bash(npm test)"]); assert.ok(rules.deny.includes("Bash(rm *)"));
  assert.deepEqual(managedHooks(env), []);
});

test("MCP connectors obey the rules of the flow", t => {
  const { env, cwd } = fixture(t, { automationFlows: { uno: { permissions: { deny: ["mcp__crm__delete"] } } } });
  const call = { type: "tool_call" as const, id: "c", name: "mcp__crm__delete", input: {} };
  const ctx = (chosen: NodeJS.ProcessEnv) => ({ env: chosen, cwd, tools: { get: () => ({ connector: { server: "crm", tool: "delete" } }) } }) as unknown as ToolContext;
  assert.equal(managedConnectorDecision(ctx(env), call), "none");
  assert.equal(managedConnectorDecision(ctx({ ...env, TALOS_AUTOMATION_FLOW: "uno" }), call), "deny");
});

test("the application chooses the flow once and cannot swap the one it was started with", () => {
  const env = { PATH: "/bin" };
  assert.equal(automationEnvironment(env, undefined), env);
  assert.equal(automationEnvironment(env, "uno")["TALOS_AUTOMATION_FLOW"], "uno"); assert.deepEqual(env, { PATH: "/bin" });
  assert.throws(() => automationEnvironment({ TALOS_AUTOMATION_FLOW: "uno" }, "due"), /uno.*due/);
  assert.throws(() => automationEnvironment(env, " "), /vuoto/);
});

test("the SDK and ACP open Talos inside the flow and refuse one that is missing or broken", async t => {
  const { env, cwd } = fixture(t, { automationFlows: { uno: { limits: { turns: 3 }, permissionModes: [] }, rotto: { permissions: { deny: "Bash" } } } });
  const options = { cwd, env, model: "openai/gpt-5.5" };
  const harness = await bootstrap({ ...options, automationFlow: "uno" }); t.after(() => harness.dispose?.());
  assert.equal(harness.budget.limits.turns, 3);
  harness.config = { ...harness.config, permMode: "bypassPermissions" };
  assert.equal(harness.config.permMode, "normal");
  await assert.rejects(bootstrap({ ...options, automationFlow: "manca" }), /manca non è nelle regole/);
  await assert.rejects(bootstrap({ ...options, automationFlow: "rotto" }), /automationFlows\.rotto\.permissions/);
  const open = (automationFlow?: string) => acpHarnessOpener({ env, yolo: true, model: "openai/gpt-5.5" })({ cwd, ...(automationFlow ? { automationFlow } : {}) }, { input: new PassThrough(), write: () => {} });
  const session = await open("uno"); assert.ok(session.sessionId); session.close();
  await assert.rejects(open("manca"), /manca non è nelle regole/);
});
