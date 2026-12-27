import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../src/core/config.js";
import { enterpriseView } from "../src/core/enterprise-view.js";
import { installedSourcePermitted } from "../src/plugins/marketplaces.js";
import { permittedMarketplace } from "../src/plugins/marketplace-policy.js";
import { pluginPolicy } from "../src/plugins/plugin-policy.js";
import { sessionPluginDirs } from "../src/plugins/session-plugin-dirs.js";
import { loadAgentTypes } from "../src/core/agent-types.js";
import { discoverSkills } from "../src/skills/skills.js";
import { assertHookAddress, assertMinimumVersion, backgroundAgentsAllowed, companyInstructionsBlock, companyMcpServers, managedPolicy, permittedModel } from "../src/core/managed-policy.js";
import { strictestPolicy } from "../src/core/policy-merge.js";
import { registryPolicy, useRegistryReader, windowsPolicyWarning, type RegistryAnswer, type RegistryReader } from "../src/core/registry-policy.js";
import { permittedUpdate, productionTagCandidates } from "../src/core/update-check.js";
import { wslPath } from "../src/core/wsl-windows-policy.js";
import { companyText } from "../src/tui/enterprise-text.js";

function company(t: TestContext, policy: object) {
  const root = mkdtempSync(join(tmpdir(), "talos-azienda-")), file = join(root, "managed.json");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(file, JSON.stringify(policy)); mkdirSync(join(root, "config"));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_MANAGED_PERMISSIONS: file };
  return { root, env, user: (config: object) => writeFileSync(join(root, "config", "config.json"), JSON.stringify(config)) };
}
const merged = (t: TestContext, first: object, second: object) => { const all = [first, second].map(policy => managedPolicy(company(t, policy).env)); return [strictestPolicy(all[0]!, all[1]!), strictestPolicy(all[1]!, all[0]!)]; };

test("only the allowed services can be used, together with the model rules", t => {
  const { env } = company(t, { allowedProviders: ["anthropic", "openai*"], deniedModels: ["anthropic/vecchio"] });
  assert.deepEqual(["anthropic/a", "openai-codex/b", "google/c", "anthropic/vecchio", "fusion"].map(model => permittedModel(env, model)), [true, true, false, false, false]);
  for (const policy of merged(t, { allowedProviders: ["anthropic", "google"] }, { allowedProviders: ["google", "xai"] }))
    assert.deepEqual(["anthropic/a", "google/a", "xai/a"].map(model => permittedModel({}, model, policy)), [false, true, false]);
  assert.throws(() => managedPolicy(company(t, { allowedProviders: "anthropic" }).env), /controlla allowedProviders/);
});

test("a version above the maximum does not start and is never offered", t => {
  const { env } = company(t, { minimumVersion: "1.2.0", maximumVersion: "1.10.0" });
  assert.doesNotThrow(() => assertMinimumVersion(env, "1.10.0"));
  assert.throws(() => assertMinimumVersion(env, "1.10.1"), /fino alla 1\.10\.0/);
  const update = (version: string) => ({ currentVersion: "1.9.0", version, tag: "v" + version });
  assert.equal(permittedUpdate(env, update("1.11.0")), null);
  assert.equal(permittedUpdate(env, update("1.10.0"))?.version, "1.10.0");
  const tags = ["v1.14.0", "v1.13.0", "v1.12.0", "v1.11.0", "v1.10.0"].map(name => ({ name }));
  assert.deepEqual(productionTagCandidates("1.9.0", tags, item => permittedUpdate(env, item) !== null).map(item => item.version), ["1.10.0"]);
  for (const policy of merged(t, { maximumVersion: "1.9.0" }, { maximumVersion: "1.10.0" })) assert.equal(policy.maximumVersion, "1.9.0");
  for (const wrong of [{ maximumVersion: "latest" }, { minimumVersion: "2.0.0", maximumVersion: "1.0.0" }]) assert.throws(() => managedPolicy(company(t, wrong).env), /controlla maximumVersion/);
});

test("the starting mode is only a default and never exceeds the allowed modes", t => {
  const mode = (policy: object, config?: object) => { const { env, root, user } = company(t, policy); if (config) user(config); return buildConfig({ cwd: root, env }).permMode; };
  assert.equal(mode({ defaultPermissionMode: "plan" }), "plan");
  assert.equal(mode({ defaultPermissionMode: "plan" }, { permMode: "acceptEdits" }), "acceptEdits");
  assert.equal(mode({ defaultPermissionMode: "auto", permissionModes: ["acceptEdits"] }), "normal");
  assert.equal(mode({ defaultPermissionMode: "acceptEdits", permissionModes: ["acceptEdits"] }), "acceptEdits");
  for (const policy of merged(t, { defaultPermissionMode: "auto" }, { defaultPermissionMode: "plan" })) assert.equal(policy.defaultPermissionMode, "plan");
  assert.throws(() => managedPolicy(company(t, { defaultPermissionMode: "libera" }).env), /controlla defaultPermissionMode/);
});

test("the new rules are shown to the user", t => {
  const { env } = company(t, { allowedProviders: ["anthropic"], maximumVersion: "9.0.0", defaultPermissionMode: "plan" });
  const text = companyText(enterpriseView(env));
  for (const shown of [/anthropic/, /9\.0\.0/, /: plan/]) assert.match(text, shown);
});

test("inside WSL the Windows rules apply and stay when Windows stops answering", t => {
  const root = mkdtempSync(join(tmpdir(), "talos-wsl-")), remembered = join(root, "talos", "windows-policy.json");
  let answers = true, now = Date.UTC(2026, 11, 28), reads = 0, present = true, restore = () => {};
  t.after(() => { restore(); rmSync(root, { recursive: true, force: true }); });
  const base = "SOFTWARE\\Policies", key = (keys: string[], values: [string, { type: string; data: string }][] = []): RegistryAnswer => ({ kind: "key", keys, values: new Map(values) });
  const read: RegistryReader = path => {
    reads++;
    if (!answers) return { kind: "failed", reason: "ETIMEDOUT" };
    if (path === `HKLM\\${base}`) return key(present ? ["GobidGroup"] : []);
    if (path === `HKLM\\${base}\\GobidGroup`) return key(["Talos"]);
    return path.startsWith("HKLM") ? key([], [["settings", { type: "REG_SZ", data: '{"deniedModels":["x/*"]}' }]]) : key([]);
  };
  const restart = () => { restore(); restore = useRegistryReader({ platform: "linux", wsl: true, read, now: () => now, remembered }); };
  answers = false; restart();
  assert.equal(registryPolicy({}), undefined);
  assert.match(windowsPolicyWarning({}) ?? "", /non so se ci sono regole/);
  answers = true; now += 6 * 60_000; restart();
  assert.equal(registryPolicy({})?.state, "ready");
  assert.equal(windowsPolicyWarning({}), undefined);
  const once = reads; restart(); registryPolicy({}); assert.equal(reads, once);
  answers = false; now += 61 * 60_000; restart();
  assert.equal(registryPolicy({})?.state, "ready");
  assert.match(windowsPolicyWarning({}) ?? "", /ultima volta, il 2026-12-28/);
  const failed = reads; restart(); registryPolicy({}); assert.equal(reads, failed);
  answers = true; present = false; now += 6 * 60_000; restart();
  assert.equal(registryPolicy({}), undefined);
  assert.equal(windowsPolicyWarning({}), undefined);
  assert.equal(wslPath("C:\\ProgramData\\Talos\\regole.json", "/mnt"), "/mnt/c/ProgramData/Talos/regole.json");
  assert.throws(() => wslPath("\\\\server\\regole.json", "/mnt"), /non raggiungibile/);
});

test("denied MCP servers never start and company ones reach everybody", t => {
  const { env } = company(t, { allowedMcpServers: ["note"], deniedMcpServers: ["spia", { url: "https://*.vietato.example/*" }], mcpServers: { azienda: { url: "https://mcp.example.com" }, note: { command: "note-aziendali" }, spia: { command: "x" } } });
  const servers = companyMcpServers(env, { note: { command: "mie" }, altro: { command: "y" }, spia: { command: "z" } });
  assert.deepEqual(servers, { note: { command: "note-aziendali" }, azienda: { url: "https://mcp.example.com" } });
  const open = company(t, { deniedMcpServers: [{ url: "https://*.vietato.example/*" }] }).env;
  assert.deepEqual(Object.keys(companyMcpServers(open, { a: { url: "https://x.vietato.example/m" }, b: { command: "b" } })), ["b"]);
  for (const policy of merged(t, { deniedMcpServers: ["a"] }, { deniedMcpServers: ["b"] })) assert.equal(policy.deniedMcpServers!.length, 2);
  for (const wrong of [{ mcpServers: { a: {} } }, { mcpServers: { a: { command: "x", url: "https://y" } } }]) assert.throws(() => managedPolicy(company(t, wrong).env), /controlla mcpServers\.a/);
});

test("denied catalogs cannot be used, not even by plugins already installed, and session plugins can be turned off", async t => {
  const { env, root } = company(t, { deniedMarketplaces: ["cattivi/*"], disableSessionPlugins: true });
  assert.deepEqual(["cattivi/uno", "https://github.com/Cattivi/uno.git", "buoni/uno"].map(source => permittedMarketplace(env, source, root)), [false, false, true]);
  writeFileSync(join(root, "config", "plugins.json"), JSON.stringify({ marketplaceRecords: { neri: { source: "cattivi/uno", path: root }, bianchi: { source: "buoni/uno", path: root } } }));
  assert.deepEqual(["p@neri", "p@bianchi", "https://github.com/cattivi/due.git", "Creato in Talos"].map(source => installedSourcePermitted(env, source)), [false, true, false, true]);
  await assert.rejects(sessionPluginDirs([root], [], root, env), /non permettono --plugin-dir/);
  assert.deepEqual(pluginPolicy({ ...env, TALOS_PLUGIN_DIRS: root }, root).dirs, []);
  const both = company(t, { allowedMarketplaces: ["cattivi/uno", "buoni/*"], deniedMarketplaces: ["cattivi/*"] }).env;
  assert.deepEqual(["cattivi/uno", "buoni/uno", "altri/uno"].map(source => permittedMarketplace(both, source, root)), [false, true, false]);
});

test("company plugins are active for everybody and other sources can be closed", t => {
  const pack = mkdtempSync(join(tmpdir(), "talos-pacco-")); t.after(() => rmSync(pack, { recursive: true, force: true }));
  mkdirSync(join(pack, ".claude-plugin")); mkdirSync(join(pack, "agents"));
  writeFileSync(join(pack, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "azienda", version: "1.0.0", description: "x" }));
  writeFileSync(join(pack, "agents", "revisore.md"), "---\nname: revisore\ndescription: x\n---\nControlla");
  const prepare = (companyOnly: string[]) => {
    const { env, root } = company(t, { pluginFolders: [pack], disableSessionPlugins: true, ...(companyOnly.length ? { companyOnly } : {}) });
    mkdirSync(join(root, "config", "agents")); writeFileSync(join(root, "config", "agents", "mio.md"), "---\nname: mio\ndescription: x\n---\nx");
    mkdirSync(join(root, ".talos", "skills", "mia"), { recursive: true }); writeFileSync(join(root, ".talos", "skills", "mia", "SKILL.md"), "---\nname: mia\ndescription: x\n---\nx");
    const agents = loadAgentTypes(root, env).map(type => type.name);
    return { dirs: pluginPolicy(env, root).dirs, own: agents.includes("mio"), shared: agents.includes("azienda:revisore"), builtin: agents.includes("general-purpose"),
      skill: discoverSkills(root, { env }).some(skill => skill.name === "mia"), forced: discoverSkills(root, { env, disabled: true, extraPaths: [join(root, ".talos", "skills", "mia")] }).length, servers: Object.keys(companyMcpServers(env, { mio: { command: "x" } })), hooks: managedPolicy(env).managedHooksOnly };
  };
  assert.deepEqual(prepare([]), { dirs: [pack], own: true, shared: true, builtin: true, skill: true, forced: 1, servers: ["mio"], hooks: false });
  assert.deepEqual(prepare(["skills", "agents", "hooks", "mcp", "plugins"]), { dirs: [pack], own: false, shared: true, builtin: true, skill: false, forced: 0, servers: [], hooks: true });
  assert.throws(() => managedPolicy(company(t, { companyOnly: ["tutto"] }).env), /controlla companyOnly/);
  assert.throws(() => managedPolicy(company(t, { pluginFolders: ["relativa"] }).env), /controlla pluginFolders/);
});

test("company instructions, starting model, hook sites and background agents follow the rules", t => {
  const { env, root, user } = company(t, { instructions: "Rispondi in modo formale", defaultModel: "google/uno", allowedHookDomains: ["hook.example.com", "*.interno.example"], disableBackgroundAgents: true });
  assert.match(companyInstructionsBlock(env), /Rispondi in modo formale/);
  assert.equal(companyInstructionsBlock({}), "");
  assert.equal(buildConfig({ cwd: root, env }).model, "google/uno");
  user({ model: "openai/due" }); assert.equal(buildConfig({ cwd: root, env }).model, "openai/due");
  const refused = company(t, { defaultModel: "google/uno", allowedProviders: ["openai"] });
  assert.notEqual(buildConfig({ cwd: refused.root, env: refused.env }).model, "google/uno");
  assert.doesNotThrow(() => { assertHookAddress(env, "https://hook.example.com/a"); assertHookAddress(env, "https://a.interno.example/b"); assertHookAddress({}, "https://altro.example"); });
  for (const address of ["https://altro.example", "https://interno.example", "https://hook.example.com.altro.example"]) assert.throws(() => assertHookAddress(env, address), /non permettono hook/);
  assert.deepEqual([backgroundAgentsAllowed(env), backgroundAgentsAllowed({})], [false, true]);
});

test("every rule says where it comes from and a file chosen by the user adds nothing to the registry", t => {
  const { env } = company(t, { maxEffort: "low", mcpServers: { mio: { command: "x" } }, instructions: "mie" });
  assert.deepEqual(Object.keys(enterpriseView(env).origins), ["maxEffort", "mcpServers", "instructions"]);
  const key = (keys: string[], data?: string): RegistryAnswer => ({ kind: "key", keys, values: new Map(data ? [["settings", { type: "REG_SZ", data }]] : []) });
  const restore = useRegistryReader({ platform: "win32", read: path => path === "HKLM\\SOFTWARE\\Policies" ? key(["GobidGroup"]) : path.endsWith("\\GobidGroup") ? key(["Talos"]) : key([], '{"maxEffort":"high","allowedMcpServers":[]}') });
  t.after(restore);
  const view = enterpriseView(env), registry = "HKLM\\SOFTWARE\\Policies\\GobidGroup\\Talos";
  assert.deepEqual(view.origins, { maxEffort: [registry, env.TALOS_MANAGED_PERMISSIONS], allowedMcpServers: [registry] });
  assert.equal(view.rules.maxEffort, "low");
  assert.deepEqual(companyMcpServers(env, { mio: { command: "x" } }), {});
  assert.equal(companyInstructionsBlock(env), "");
  assert.match(companyText(view), /maxEffort: HKLM/);
});
