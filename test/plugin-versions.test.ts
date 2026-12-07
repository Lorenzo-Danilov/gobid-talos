import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installPlugin, installedPluginRoot, uninstallPlugin } from "../src/plugins/store.js";
import { pluginScopeEnvironment, clearPluginScope } from "../src/plugins/scopes.js";
import { selectPluginVersion } from "../src/plugins/version-selection.js";
import { updateInstalledPlugin } from "../src/plugins/update.js";
import { PluginRuntime } from "../src/plugins/runtime.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { inspectPlugin } from "../src/plugins/manifest.js";

function source(root: string, folder: string, version: string) {
  const dir = join(root, folder); mkdirSync(join(dir, ".claude-plugin"), { recursive: true }); mkdirSync(join(dir, "skills/version"), { recursive: true });
  writeFileSync(join(dir, ".claude-plugin/plugin.json"), JSON.stringify({ name: "versioned", version }));
  writeFileSync(join(dir, "skills/version/SKILL.md"), `---\nname: version\ndescription: Version\n---\nVERSION ${version}`); return dir;
}
test("two project runtimes select independent versions with local precedence and scope-only updates", async t => {
  const root = mkdtempSync(join(tmpdir(), "plugin-versions-")), a = join(root, "a"), b = join(root, "b"); mkdirSync(a); mkdirSync(b);
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }, envA = pluginScopeEnvironment(env, a, true), envB = pluginScopeEnvironment(env, b, true);
  const v1 = source(root, "v1", "1.0.0"), v2 = source(root, "v2", "2.0.0"), v3 = source(root, "v3", "3.0.0");
  const installed = installPlugin(env, v1);
  selectPluginVersion(envA, v2, "project", true, v2);
  selectPluginVersion(envB, v1, "project", true, v1);
  assert.equal(installedPluginRoot(env, "versioned"), installed.root);
  assert.equal(inspectPlugin(installedPluginRoot(envA, "versioned")).version, "2.0.0");
  assert.equal(inspectPlugin(installedPluginRoot(envB, "versioned")).version, "1.0.0");
  selectPluginVersion(envA, v3, "local", true, v3);
  assert.equal(inspectPlugin(installedPluginRoot(envA, "versioned")).version, "3.0.0");
  clearPluginScope(envA, "versioned", "local");
  const registryA = new ToolRegistry(), registryB = new ToolRegistry(), runtimeA = new PluginRuntime(new ExtensionHost(registryA, a), registryA, envA, a), runtimeB = new PluginRuntime(new ExtensionHost(registryB, b), registryB, envB, b);
  t.after(() => { runtimeA.close(); runtimeB.close(); });
  await Promise.all([runtimeA.reload(), runtimeB.reload()]);
  assert.match(runtimeA.skills()[0]!.body, /VERSION 2.0.0/); assert.match(runtimeB.skills()[0]!.body, /VERSION 1.0.0/);
  source(root, "v2", "2.1.0");
  await updateInstalledPlugin(envA, "versioned", { cwd: a, env: envA, signal: new AbortController().signal, confirm: async () => true });
  assert.equal(inspectPlugin(installedPluginRoot(envA, "versioned")).version, "2.1.0");
  assert.equal(inspectPlugin(installedPluginRoot(envB, "versioned")).version, "1.0.0");
  assert.equal(inspectPlugin(installedPluginRoot(pluginScopeEnvironment(env, a, false), "versioned")).version, "1.0.0");
  assert.throws(() => uninstallPlugin(env, "versioned"), /processo o worker/);
  runtimeA.close(); runtimeB.close();
  assert.throws(() => uninstallPlugin(env, "versioned"), /scope/);
  const publicSettings = readFileSync(join(a, ".talos/plugins.json"), "utf8");
  assert.doesNotMatch(publicSettings, /\.versions|\/config\/plugins/);
});
test("bad or missing pins fail visibly and invalid selection preserves the prior version", () => {
  const root = mkdtempSync(join(tmpdir(), "plugin-pins-")), cwd = join(root, "project"); mkdirSync(cwd);
  const env = pluginScopeEnvironment({ ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }, cwd, true);
  const v1 = source(root, "v1", "1.0.0"); installPlugin(env, v1);
  selectPluginVersion(env, v1, "project", true, v1);
  const original = installedPluginRoot(env, "versioned");
  assert.throws(() => selectPluginVersion(pluginScopeEnvironment(env, cwd, false), v1, "project", true), /fidato/);
  assert.equal(installedPluginRoot(env, "versioned"), original);
  rmSync(original, { recursive: true });
  assert.throws(() => installedPluginRoot(env, "versioned"), /non disponibile/);
});
