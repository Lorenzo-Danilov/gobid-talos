import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { governedConfig, managedPolicy, managedPolicyPath, permitsBypass, permittedHooks, permittedMcpServers, permittedMode, permittedModel, permittedModes } from "../src/core/managed-policy.js";
import { loadPermissionRules, permissionDecision, setSessionPermissionRules } from "../src/core/permission-rules.js";
import { sandboxPolicy, sandboxProcess, saveSandboxPolicy } from "../src/core/sandbox.js";
import { defaultRegistry, resolveStartupModel } from "../src/providers/registry.js";
import { HookRuntime } from "../src/hooks/runtime.js";
import { readHooks, removeHook, saveHook } from "../src/hooks/store.js";
import { normalizeHook } from "../src/hooks/definition.js";
import { skillHookBindings } from "../src/skills/skill-hooks.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { nextPermMode } from "../src/tui/perm-mode.js";

function fixture(t: TestContext, policy?: unknown) {
  const root = mkdtempSync(join(tmpdir(), "managed-policy-")), config = join(root, "config"), file = join(root, "managed.json");
  mkdirSync(config); t.after(() => rmSync(root, { recursive: true, force: true }));
  if (policy !== undefined) writeFileSync(file, typeof policy === "string" ? policy : JSON.stringify(policy));
  const env: NodeJS.ProcessEnv = { HOME: root, PATH: process.env["PATH"], TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: file };
  return { root, config, file, env };
}
const hook = (id: string) => normalizeHook({ id, event: "PreToolUse", command: process.execPath, args: ["-e", "process.exit(0)"] });

test("the system file wins over the variable a user can change", t => {
  const { root, env } = fixture(t, { permissionModes: ["bypassPermissions"] }), system = join(root, "system.json");
  assert.equal(managedPolicyPath(env, system), env["TALOS_MANAGED_PERMISSIONS"]);
  writeFileSync(system, JSON.stringify({ permissionModes: [] }));
  assert.equal(managedPolicyPath(env, system), system);
  assert.equal(managedPolicyPath({}, system), system);
  assert.deepEqual(managedPolicy(env, system).permissionModes, []);
});

test("without a policy nothing changes", () => {
  const env = {}, config = { permMode: "bypassPermissions" as const, fusion: null };
  assert.equal(governedConfig(env, config), config);
  assert.equal(permitsBypass(env), true);
  assert.equal(permittedModel(env, "openai/any"), true);
});

test("blocked modes fall back to asking and are skipped while cycling", t => {
  const { env } = fixture(t, { permissionModes: ["acceptEdits"] });
  assert.equal(permittedMode(env, "bypassPermissions"), "normal");
  assert.equal(permittedMode(env, "plan"), "plan");
  assert.equal(permitsBypass(env), false);
  assert.deepEqual(permittedModes(env), ["normal", "acceptEdits", "plan"]);
  assert.equal(nextPermMode("plan", permittedModes(env)), "normal");
  assert.equal(governedConfig(env, { permMode: "auto" as const, fusion: undefined }).permMode, "normal");
});

test("only allowed models resolve and the startup model falls back to one of them", t => {
  const { env } = fixture(t, { allowedModels: ["anthropic/claude-*"] });
  const registry = defaultRegistry({ ...env, ANTHROPIC_API_KEY: "test", OPENAI_API_KEY: "test", TALOS_NO_OAUTH: "1" });
  assert.equal(registry.resolve("openai/gpt-5"), null);
  assert.equal(registry.resolve("anthropic/claude-sonnet-4-6")?.modelId, "claude-sonnet-4-6");
  assert.match(resolveStartupModel(registry, "openai/gpt-5").model, /^anthropic\/claude-/);
  assert.equal(permittedModel(env, "fusion"), false);
});

test("MCP servers are recognised by address or command, not only by name", t => {
  const { env } = fixture(t, { allowedMcpServers: ["notes", { name: "git", command: ["npx", "-y", "git-mcp"] }, { url: "https://mcp.example.com/*" }] });
  const allowed = permittedMcpServers(env, {
    notes: { command: "anything" },
    git: { command: "npx", args: ["-y", "git-mcp"] },
    docs: { url: "https://mcp.example.com/docs" },
    other: { url: "https://evil.example.net/mcp.example.com/" },
    mixed: { url: "https://mcp.example.com/docs", command: "sh" },
  });
  assert.deepEqual(Object.keys(allowed), ["notes", "git", "docs"]);
  assert.deepEqual(permittedMcpServers(env, { git: { command: "npx", args: ["-y", "other"] } }), {});
});

test("the sandbox can only get stricter and commands cannot leave it", t => {
  const { env, root } = fixture(t, { sandbox: { enabled: true, network: false, protectCredentials: true, allowedDomains: ["Example.com"], denyReadPaths: ["/srv/secret"] } });
  saveSandboxPolicy({ TALOS_CONFIG_DIR: env["TALOS_CONFIG_DIR"] }, { enabled: false, network: true, protectCredentials: false, writePaths: [], denyReadPaths: ["/mine"], allowedDomains: ["*.other.org"], allowPrivateNetwork: true });
  const policy = sandboxPolicy({ ...env, TALOS_SANDBOX: "0", TALOS_SANDBOX_NETWORK: "1" });
  assert.equal(policy.enabled, true); assert.equal(policy.network, false); assert.equal(policy.protectCredentials, true);
  assert.deepEqual(policy.allowedDomains, ["example.com"]); assert.equal(policy.allowPrivateNetwork, false);
  assert.deepEqual(policy.denyReadPaths, ["/mine", "/srv/secret"]);
  assert.throws(() => sandboxProcess("true", [], { cwd: root, env }, { escape: true }), /regole aziendali/);
});

test("only company allow rules count when requested, while denials always add up", t => {
  const { env, root, config } = fixture(t, { allowManagedPermissionRulesOnly: true, permissions: { allow: ["Bash(git status)"], deny: ["Read(./secret)"] } });
  writeFileSync(join(config, "permissions.json"), JSON.stringify({ allow: ["Bash(npm test)"], deny: ["Bash(rm *)"] }));
  const session = {}; setSessionPermissionRules(session, { allow: ["Bash(make)"], ask: [], deny: [] });
  const rules = loadPermissionRules(env, root, true, session);
  assert.deepEqual(rules.allow, ["Bash(git status)"]);
  assert.deepEqual(rules.deny, ["Bash(rm *)", "Read(./secret)"]);
  assert.equal(permissionDecision(rules, { type: "tool_call", id: "1", name: "bash", input: { command: "make" } }, root, env), "none");
});

test("company hooks run first, cannot be edited and can exclude all the others", async t => {
  const { env, root, file } = fixture(t, { hooks: { audit: { event: "PreToolUse", command: process.execPath, args: ["-e", "process.exit(0)"] } } });
  saveHook(env, root, "user", hook("mine"));
  const runtime = new HookRuntime(new ExtensionHost(new ToolRegistry(), root), env, root, true); t.after(() => runtime.close());
  await runtime.reload();
  assert.deepEqual(runtime.inventory().map(entry => [entry.key, entry.active]), [["managed:audit", true], ["user:mine", true]]);
  assert.equal(runtime.bindings().length, 2);
  assert.throws(() => saveHook(env, root, "managed", hook("audit"), true), /amministratore/);
  assert.throws(() => removeHook(env, root, "managed", "audit"), /amministratore/);
  writeFileSync(file, JSON.stringify({ allowManagedHooksOnly: true, hooks: { audit: { event: "PreToolUse", command: "true" } } }));
  await runtime.reload();
  assert.deepEqual(runtime.inventory().map(entry => entry.key), ["managed:audit"]);
  assert.deepEqual(permittedHooks(env, [1, 2]), []);
  const skill = { name: "s", description: "", path: join(root, "SKILL.md"), hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "true" }] }] } };
  assert.deepEqual(skillHookBindings(skill as unknown as Parameters<typeof skillHookBindings>[0], { cwd: root, sessionDir: root, sessionId: "s", env, signal: new AbortController().signal }), []);
});

test("a broken policy stops with the file and field to fix", t => {
  const broken = fixture(t, "{");
  assert.throws(() => managedPolicy(broken.env), new RegExp("non leggibili in .*managed\\.json"));
  for (const [policy, field] of [[{ allowedModels: "all" }, "allowedModels"], [{ sandbox: { enabled: "yes" } }, "enabled"], [{ allowedMcpServers: [{}] }, "allowedMcpServers"], [{ sandbox: { allowedDomains: ["a b"] } }, "sandbox"]] as const) {
    const { env } = fixture(t, policy);
    assert.throws(() => managedPolicy(env), new RegExp("controlla " + field));
  }
  const { env, root } = fixture(t, { hooks: { "Bad Name": {} } });
  assert.throws(() => readHooks(env, root, "managed"), /controlla hooks/);
});
