import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { corporateTls, presentsIdentity } from "../src/core/corporate-tls.js";
import { ManagedPolicyError, governedConfig, managedAllowFile, managedPolicy, permittedHooks, permittedMcpServers, permittedMode, permittedModel, permittedModes, refusedModel, withManagedSandbox } from "../src/core/managed-policy.js";
import { loadPermissionRules } from "../src/core/permission-rules.js";
import { registryCommand, useRegistryReader, type RegistryAnswer } from "../src/core/registry-policy.js";
import { budgetLimits } from "../src/core/run-budget.js";
import { sandboxDestination } from "../src/core/sandbox-network-policy.js";
import { sandboxPolicy } from "../src/core/sandbox.js";
import { traceTarget } from "../src/core/turn-traces.js";
import { managedHooks } from "../src/hooks/store.js";

const BASE = "HKLM\\SOFTWARE\\Policies", PRODUCT = `${BASE}\\GobidGroup\\Talos`;
const key = (keys: string[], settings?: string): RegistryAnswer => ({ kind: "key", keys, values: new Map(settings === undefined ? [] : [["settings", { type: "REG_SZ", data: settings }]]) });

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "registry-rules-")), config = join(root, "config"), system = join(root, "system.json"), own = join(root, "own.json");
  mkdirSync(config);
  const env: NodeJS.ProcessEnv = { HOME: root, PATH: process.env["PATH"], TALOS_CONFIG_DIR: config };
  let restore = () => {};
  t.after(() => { restore(); rmSync(root, { recursive: true, force: true }); });
  const registry = (settings: unknown) => {
    const text = typeof settings === "string" ? settings : JSON.stringify(settings);
    const answers: Record<string, RegistryAnswer> = { [BASE]: key(["GobidGroup"]), [`${BASE}\\GobidGroup`]: key(["Talos"]), [PRODUCT]: key([], text) };
    restore(); restore = useRegistryReader({ platform: "win32", read: name => answers[name] ?? { kind: "refused" } });
  };
  const broken = () => { restore(); restore = useRegistryReader({ platform: "win32", read: () => ({ kind: "failed", reason: "ETIMEDOUT" }) }); };
  return { root, config, system, own, env, registry, broken,
    systemRules: (value: unknown) => writeFileSync(system, JSON.stringify(value)),
    ownRules: (value: unknown) => { writeFileSync(own, JSON.stringify(value)); env["TALOS_MANAGED_PERMISSIONS"] = own; } };
}
const OPEN = { enabled: false, network: true, protectCredentials: false, denyReadPaths: ["/mio"] };
const hook = (command: string) => ({ event: "PreToolUse", command });

test("every rule works from the registry alone", t => {
  const { env, registry } = fixture(t);
  registry({ permissionModes: ["acceptEdits"], allowedModels: ["anthropic/*"], allowedMcpServers: ["notes"], limits: { turns: 5, costUsd: 2 }, telemetryEndpoint: "https://otel.example.com",
    sandbox: { enabled: true, network: false, denyReadPaths: ["/segreti"] }, hooks: { audit: hook("audit") }, allowManagedHooksOnly: true });
  assert.deepEqual([...permittedModes(env)].sort(), ["acceptEdits", "normal", "plan"]);
  assert.equal(permittedMode(env, "bypassPermissions"), "normal"); assert.equal(governedConfig(env, { permMode: "bypassPermissions" as const, fusion: undefined }).permMode, "normal");
  assert.equal(permittedModel(env, "anthropic/claude"), true); assert.equal(permittedModel(env, "openai/gpt"), false);
  assert.deepEqual(Object.keys(permittedMcpServers(env, { notes: { command: "a" }, altro: { command: "b" } })), ["notes"]);
  assert.deepEqual(budgetLimits({ ...env, TALOS_LIMIT_TURNS: "50" }), { turns: 5, costUsd: 2 });
  const sandbox = sandboxPolicy({ ...env, TALOS_SANDBOX: "0", TALOS_SANDBOX_NETWORK: "1" });
  assert.equal(sandbox.enabled, true); assert.equal(sandbox.network, false); assert.deepEqual(sandbox.denyReadPaths, ["/segreti"]);
  assert.deepEqual(managedHooks(env).map(item => item.id), ["audit"]); assert.deepEqual(permittedHooks(env, [1]), []);
  assert.match(traceTarget(env)?.url ?? "", /otel\.example\.com/);
});

test("when registry and file disagree the strictest one wins, whichever side it is on", t => {
  const { env, system, registry, systemRules } = fixture(t);
  const strict = { permissionModes: ["auto"], allowedModels: ["anthropic/claude-*"], allowedMcpServers: [{ name: "git", command: ["npx", "git-mcp"] }], limits: { turns: 3, tokens: 1000 },
    sandbox: { enabled: true, network: false, protectCredentials: true, allowedDomains: ["*.a.example.com"], allowedPorts: [443] }, allowManagedHooksOnly: true, allowManagedPermissionRulesOnly: true };
  const loose = { permissionModes: ["auto", "bypassPermissions"], allowedModels: ["anthropic/*", "openai/*"], allowedMcpServers: ["git", "notes"], limits: { turns: 30, tokens: 9000, costUsd: 4 },
    sandbox: { enabled: false, network: true, protectCredentials: false, allowedDomains: ["*.example.com", "altro.it"], allowedPorts: [443, 8443], allowPrivateNetwork: true }, allowManagedHooksOnly: false };
  for (const [inRegistry, inFile] of [[strict, loose], [loose, strict]]) {
    registry(inRegistry); systemRules(inFile);
    const policy = managedPolicy(env, system);
    assert.deepEqual(policy.permissionModes, ["auto"]); assert.equal(policy.managedHooksOnly, true); assert.equal(policy.managedRulesOnly, true);
    assert.equal(permittedModel(env, "anthropic/claude-x", policy), true); assert.equal(permittedModel(env, "anthropic/altro", policy), false); assert.equal(permittedModel(env, "openai/gpt", policy), false);
    assert.deepEqual(Object.keys(permittedMcpServers(env, { git: { command: "npx", args: ["git-mcp"] }, notes: { command: "n" } }, policy)), ["git"]);
    assert.deepEqual(Object.keys(permittedMcpServers(env, { git: { command: "altro" } }, policy)), []);
    assert.deepEqual(policy.limits, { turns: 3, tokens: 1000, costUsd: 4 });
    const sandbox = withManagedSandbox(env, OPEN, policy.sandbox);
    assert.equal(sandbox.enabled, true); assert.equal(sandbox.network, false); assert.equal(sandbox.protectCredentials, true); assert.deepEqual(sandbox.denyReadPaths, ["/mio"]);
    const rules = policy.sandbox!.networkRules!;
    assert.equal(sandboxDestination(rules, "x.a.example.com", 443), "x.a.example.com"); assert.equal(rules.allowPrivateNetwork, false);
    for (const [host, port] of [["b.example.com", 443], ["altro.it", 443], ["x.a.example.com", 8443]] as const) assert.throws(() => sandboxDestination(rules, host, port));
  }
});

test("rules that share nothing close access instead of opening it", t => {
  const { env, system, registry, systemRules } = fixture(t);
  registry({ permissionModes: ["auto"], allowedModels: ["openai/*"], sandbox: { allowedDomains: ["a.it"], allowedPorts: [443] }, network: { clientCert: "/c", clientCertHosts: ["a.it"] } });
  systemRules({ permissionModes: ["acceptEdits"], allowedModels: ["anthropic/*"], sandbox: { allowedDomains: ["a.it"], allowedPorts: [8443] }, network: { clientCertHosts: ["b.it"] } });
  const policy = managedPolicy(env, system);
  assert.deepEqual(policy.permissionModes, []); assert.equal(permittedModel(env, "openai/gpt", policy), false); assert.equal(permittedModel(env, "anthropic/claude", policy), false);
  for (const port of [443, 8443]) assert.throws(() => sandboxDestination(policy.sandbox!.networkRules!, "a.it", port));
  assert.deepEqual(policy.network?.clientCertHosts, []);
});

test("certificates come whole from one side and an empty list of sites means none", t => {
  const { root, env, system, registry, systemRules } = fixture(t), pem = join(root, "c.pem"); writeFileSync(pem, "pem");
  registry({ network: { clientCert: pem, systemCa: true } }); systemRules({ network: { clientCert: "/altro", clientKey: "/altra-chiave", caFile: "/ca", systemCa: false } });
  assert.deepEqual(managedPolicy(env, system).network, { caFile: "/ca", systemCa: false, clientCert: pem, clientKey: undefined, clientCertHosts: undefined });
  registry({ network: { clientCert: pem, clientCertHosts: [] } });
  assert.equal(presentsIdentity(corporateTls(env)!, "qualsiasi.it"), false);
  registry({ network: { clientCert: pem } });
  assert.equal(presentsIdentity(corporateTls({ ...env, TALOS_CLIENT_CERT_HOSTS: "" })!, "qualsiasi.it"), true);
});

test("hooks of both sides run, even with the same name", t => {
  const { env, system, registry, systemRules } = fixture(t);
  registry({ hooks: { audit: hook("dal-registro"), uguale: hook("x") } }); systemRules({ hooks: { audit: hook("dal-file"), uguale: hook("x") } });
  assert.deepEqual(managedPolicy(env, system).hooks, { audit: hook("dal-file"), "audit-2": hook("dal-registro"), uguale: hook("x") });
});

test("when the registry accepts only company rules, a file chosen by the user can only add bans", t => {
  const { env, config, registry, ownRules } = fixture(t);
  writeFileSync(join(config, "permissions.json"), JSON.stringify({ allow: ["Bash(curl *)"], deny: ["Read(.env)"] }));
  registry({ permissions: { allow: ["Bash(git status)"] }, allowManagedPermissionRulesOnly: true, allowManagedHooksOnly: true });
  ownRules({ permissions: { allow: ["Bash(rm *)"], deny: ["Write"] }, hooks: { mio: hook("mio") }, telemetryEndpoint: "https://mio.it", network: { caFile: "/mio" }, limits: { turns: 2 } });
  const rules = loadPermissionRules(env, config), policy = managedPolicy(env);
  assert.deepEqual(rules.allow, ["Bash(git status)"]); assert.deepEqual([...rules.deny].sort(), ["Read(.env)", "Write"]);
  assert.deepEqual(policy.hooks, {}); assert.deepEqual(policy.limits, { turns: 2 }); assert.equal(managedAllowFile(env), undefined);
});

test("an unusable registry closes everything, one that cannot be checked asks for confirmation", t => {
  const { env, registry, broken } = fixture(t);
  registry("{rotto");
  assert.equal(permittedMode(env, "bypassPermissions"), "normal"); assert.deepEqual(permittedMcpServers(env, { a: { command: "a" } }), {});
  assert.match(refusedModel(env, "anthropic/claude")?.message ?? "", /non utilizzabili in HKLM.*JSON non valido/);
  registry({ limits: { turns: -1 } }); assert.throws(() => managedPolicy(env), (error: Error) => error instanceof ManagedPolicyError && /HKLM.*limits\.turns/.test(error.message));
  broken();
  assert.equal(permittedMode(env, "bypassPermissions"), "normal"); assert.equal(permittedModel(env, "anthropic/claude"), true); assert.equal(refusedModel(env, "anthropic/claude"), undefined);
});

test("a changed SystemRoot cannot point to a fake reg.exe", () => {
  assert.equal(registryCommand({ SystemRoot: "C:\\finta" }, () => true), "C:\\Windows\\System32\\reg.exe");
  assert.equal(registryCommand({ SystemRoot: "D:\\Windows" }, () => false), "D:\\Windows\\System32\\reg.exe");
});
