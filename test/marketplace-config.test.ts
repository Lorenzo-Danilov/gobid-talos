import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { normalizePluginOptions } from "../src/plugins/options.js";
import { refreshMarketplace, marketplaces } from "../src/plugins/marketplaces.js";
import { installPluginPlan } from "../src/plugins/install-plan.js";
import { installedPlugins, installedPluginRoot } from "../src/plugins/store.js";
import { updateInstalledPlugin } from "../src/plugins/update.js";
import { savePluginSecrets, readPluginSecrets, pluginSecretsPath } from "../src/plugins/secrets.js";

function fixture() { const cwd = mkdtempSync(join(tmpdir(), "marketplace-config-")); return { cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }, signal: new AbortController().signal }; }
function plugin(path: string, name: string, version: string, dependencies: unknown[] = []) {
  mkdirSync(join(path, ".claude-plugin"), { recursive: true }); mkdirSync(join(path, "skills/main"), { recursive: true });
  writeFileSync(join(path, ".claude-plugin/plugin.json"), JSON.stringify({ name, version, dependencies }));
  writeFileSync(join(path, "skills/main/SKILL.md"), `---\nname: main\ndescription: Main\n---\nVERSION ${version}`);
}

test("plugin options validate actual types, fixed choices, numeric limits and multiple values", () => {
  const fields = { enabled: { type: "boolean" }, limit: { type: "number", min: 1, max: 10 }, tone: { type: "string", options: ["brief", "detailed"] }, names: { type: "string", multiple: true } };
  assert.deepEqual(normalizePluginOptions(fields, { enabled: false, limit: 2, tone: "brief", names: ["one", "two"] }), { enabled: "false", limit: "2", tone: "brief", names: '["one","two"]' });
  assert.throws(() => normalizePluginOptions(fields, { limit: 100 }), /limiti/);
  assert.throws(() => normalizePluginOptions(fields, { tone: "invalid" }), /consentiti/);
  assert.throws(() => normalizePluginOptions(fields, { enabled: "yes" }), /Booleano/);
});

test("registered marketplace resolves missing dependencies before install and updates use immutable versions", async () => {
  const { cwd, env, signal } = fixture(), catalog = join(cwd, "catalog"); mkdirSync(join(catalog, ".claude-plugin"), { recursive: true });
  plugin(join(catalog, "base"), "base", "1.0.0"); plugin(join(catalog, "consumer"), "consumer", "1.0.0", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  writeFileSync(join(catalog, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "company", plugins: [{ name: "base", source: "./base" }, { name: "consumer", source: "./consumer" }] }));
  await refreshMarketplace(env, catalog, signal); assert.equal(marketplaces(env)[0]?.name, "company");
  const ctx = { cwd, env, signal, sessionId: "market", confirm: async () => true };
  await installPluginPlan(env, join(catalog, "consumer"), true, "consumer@company", ctx);
  assert.deepEqual(installedPlugins(env).map(record => record.name), ["base", "consumer"]);
  const originalRoot = installedPluginRoot(env, "consumer"); plugin(join(catalog, "consumer"), "consumer", "1.1.0", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  assert.equal((await updateInstalledPlugin(env, "consumer", ctx)).changed, true);
  const current = installedPluginRoot(env, "consumer"); assert.notEqual(current, originalRoot);
  assert.match(readFileSync(join(originalRoot, "skills/main/SKILL.md"), "utf8"), /VERSION 1.0.0/);
  assert.match(readFileSync(join(current, "skills/main/SKILL.md"), "utf8"), /VERSION 1.1.0/);
  writeFileSync(join(current, "notes.txt"), "personal");
  await assert.rejects(updateInstalledPlugin(env, "consumer", ctx), /modificato localmente/);
});

test("dependency approval denial leaves both the parent and dependencies uninstalled", async () => {
  const { cwd, env, signal } = fixture(), catalog = join(cwd, "catalog"); mkdirSync(join(catalog, ".claude-plugin"), { recursive: true });
  plugin(join(catalog, "base"), "base", "1.0.0"); plugin(join(catalog, "consumer"), "consumer", "1.0.0", ["base"]);
  writeFileSync(join(catalog, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "company", plugins: [{ name: "base", source: "./base" }] }));
  await refreshMarketplace(env, catalog, signal);
  await assert.rejects(installPluginPlan(env, join(catalog, "consumer"), true, "consumer@company", { cwd, signal, confirm: async () => false }), /non autorizzate/);
  assert.equal(installedPlugins(env).length, 0);
});

test("credential helper receives secrets only on stdin and ordinary plugin secret file stays empty", () => {
  const { cwd, env } = fixture(), helper = join(cwd, "vault.mjs"), vault = join(cwd, "vault.json"), argv = join(cwd, "argv.json");
  writeFileSync(helper, `#!/usr/bin/env node\nimport{readFileSync,writeFileSync,existsSync}from'node:fs';writeFileSync(${JSON.stringify(argv)},JSON.stringify(process.argv));const mode=process.argv[2],path=${JSON.stringify(vault)};if(mode==='write')writeFileSync(path,readFileSync(0,'utf8'));if(mode==='read'&&existsSync(path))process.stdout.write(readFileSync(path,'utf8'));`, { mode: 0o700 });
  const privateEnv = { ...env, TALOS_PLUGIN_SECRET_HELPER: helper };
  savePluginSecrets(privateEnv, "example", { key: "PRIVATE-FIXTURE" });
  assert.equal(readPluginSecrets(privateEnv, "example").key, "PRIVATE-FIXTURE");
  assert.doesNotMatch(readFileSync(argv, "utf8"), /PRIVATE-FIXTURE/);
  assert.doesNotMatch(readFileSync(pluginSecretsPath(privateEnv), "utf8"), /PRIVATE-FIXTURE/); assert.equal(existsSync(vault), true);
});

test("project and local plugin scopes layer without putting secrets into a shared project file", async () => {
  const { pluginScopeEnvironment, updatePluginScope, clearPluginScope } = await import("../src/plugins/scopes.js");
  const { installPlugin, installedPlugins } = await import("../src/plugins/store.js");
  const root = mkdtempSync(join(tmpdir(), "plugin-scopes-")), source = join(root, "source"), project = join(root, "project");
  mkdirSync(join(source, ".claude-plugin"), { recursive: true }); mkdirSync(join(source, "skills/a"), { recursive: true }); mkdirSync(project);
  writeFileSync(join(source, ".claude-plugin/plugin.json"), JSON.stringify({ name: "scoped", userConfig: { token: { type: "string", sensitive: true }, label: { type: "string" } } }));
  writeFileSync(join(source, "skills/a/SKILL.md"), "---\nname: a\ndescription: Test\n---\nTest");
  const globalEnv = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }, env = pluginScopeEnvironment(globalEnv, project, true);
  const plugin = installPlugin(globalEnv, source, false);
  updatePluginScope(env, "scoped", "project", { enabled: true, options: { token: "PRIVATE-PROJECT", label: "shared" } }, plugin.userConfig);
  assert.equal(installedPlugins(env)[0]?.enabled, true); assert.equal(installedPlugins(globalEnv)[0]?.enabled, false);
  assert.doesNotMatch(readFileSync(join(project, ".talos/plugins.json"), "utf8"), /PRIVATE-PROJECT/);
  updatePluginScope(env, "scoped", "local", { enabled: false }, plugin.userConfig); assert.equal(installedPlugins(env)[0]?.enabled, false);
  clearPluginScope(env, "scoped", "local"); assert.equal(installedPlugins(env)[0]?.options.token, "PRIVATE-PROJECT");
  assert.equal(installedPlugins(pluginScopeEnvironment(globalEnv, project, false))[0]?.enabled, false);
});

test("secret backend selection migrates every scope and retains source data when the vault fails", { skip: process.platform !== "linux" }, async () => {
  const { chmodSync } = await import("node:fs"), { savePluginSecrets, readPluginSecrets, configurePluginSecretBackend, pluginSecretBackend } = await import("../src/plugins/secrets.js");
  const root = mkdtempSync(join(tmpdir(), "secret-policy-")), config = join(root, "config"), bin = join(root, "bin"); mkdirSync(config); mkdirSync(bin);
  writeFileSync(join(config, "plugins.json"), '{"plugins":{"sample":{}}}');
  writeFileSync(join(bin, "secret-tool"), `#!/usr/local/bin/node
const fs=require('node:fs'),a=process.argv.slice(2),file=process.env.TALOS_TEST_VAULT;
if(process.env.TALOS_TEST_VAULT_FAIL==='1')process.exit(2);
let data={};try{data=JSON.parse(fs.readFileSync(file,'utf8'))}catch{}
const key=a[a.indexOf('scope')+1]+':'+a.at(-1);
if(a[0]==='lookup'){if(!data[key])process.exit(1);process.stdout.write(JSON.stringify(data[key]));}
else if(a[0]==='store'){data[key]=JSON.parse(fs.readFileSync(0,'utf8'));fs.writeFileSync(file,JSON.stringify(data));}
else if(a[0]==='clear'){delete data[key];fs.writeFileSync(file,JSON.stringify(data));}
`); chmodSync(join(bin, "secret-tool"), 0o700);
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: config, TALOS_PLUGIN_SECRET_STORE: undefined, TALOS_PLUGIN_SECRET_HELPER: undefined, TALOS_NO_GLOBAL_CONFIG: "0", PATH: bin + ":" + process.env.PATH, TALOS_TEST_VAULT: join(root, "vault.json") };
  const scoped = { ...env, TALOS_CONFIG_DIR: join(config, "scope-secrets/project/project"), TALOS_PLUGIN_SECRET_POLICY_DIR: config };
  savePluginSecrets(env, "sample", { token: "GLOBAL-PRIVATE" }); savePluginSecrets(scoped, "sample", { token: "SCOPE-PRIVATE" });
  configurePluginSecretBackend(env, "system"); assert.equal(pluginSecretBackend(scoped), "system");
  assert.doesNotMatch(readFileSync(join(config, "plugin-secrets.json"), "utf8"), /GLOBAL-PRIVATE/); assert.doesNotMatch(readFileSync(join(scoped.TALOS_CONFIG_DIR, "plugin-secrets.json"), "utf8"), /SCOPE-PRIVATE/);
  assert.equal(readPluginSecrets(env, "sample").token, "GLOBAL-PRIVATE"); assert.equal(readPluginSecrets(scoped, "sample").token, "SCOPE-PRIVATE");
  configurePluginSecretBackend(env, "file"); assert.equal(readPluginSecrets(scoped, "sample").token, "SCOPE-PRIVATE");
  assert.throws(() => configurePluginSecretBackend({ ...env, TALOS_TEST_VAULT_FAIL: "1" }, "system"), /Portachiavi/);
  assert.equal(pluginSecretBackend(env), "file"); assert.equal(readPluginSecrets(env, "sample").token, "GLOBAL-PRIVATE");
});
