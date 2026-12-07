import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { refreshMarketplace } from "../src/plugins/marketplaces.js";
import { installPluginPlan } from "../src/plugins/install-plan.js";
import { updateInstalledPlugin } from "../src/plugins/update.js";
import { pluginScopeEnvironment, pluginScopeView } from "../src/plugins/scopes.js";
import { installedPlugins, installedPluginRoot } from "../src/plugins/store.js";
import { inspectPlugin } from "../src/plugins/manifest.js";

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "scoped-graph-")), catalog = join(cwd, "catalog");
  mkdirSync(join(catalog, ".claude-plugin"), { recursive: true });
  writeFileSync(join(catalog, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "company", plugins: ["base", "consumer", "legacy"].map(name => ({ name, source: "./" + name })) }));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }, signal = new AbortController().signal;
  const project = (name: string) => { const path = join(cwd, name); mkdirSync(path); return pluginScopeEnvironment(env, path, true); };
  const a = project("a"), b = project("b");
  const plugin = (name: string, version: string, dependencies: unknown[] = []) => {
    const path = join(catalog, name); mkdirSync(join(path, ".claude-plugin"), { recursive: true }); mkdirSync(join(path, "skills/main"), { recursive: true });
    writeFileSync(join(path, ".claude-plugin/plugin.json"), JSON.stringify({ name, version, dependencies }));
    writeFileSync(join(path, "skills/main/SKILL.md"), `---\nname: main\ndescription: Main\n---\nVERSION ${version}`); return path;
  };
  const version = (env: NodeJS.ProcessEnv, name: string) => inspectPlugin(installedPluginRoot(env, name)).version;
  return { cwd, catalog, env, a, b, signal, plugin, version };
}
test("project-only identities and their dependency graph publish together without installing globally or moving another project's pins", async () => {
  const f = fixture(), ctx = { cwd: f.cwd, signal: f.signal, confirm: async () => true };
  f.plugin("base", "1.0.0"); const consumer = f.plugin("consumer", "1.0.0", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  await refreshMarketplace(f.env, f.catalog, f.signal);
  await installPluginPlan(f.a, consumer, true, "consumer@company", ctx, true, "project");
  await installPluginPlan(f.b, consumer, true, "consumer@company", ctx, true, "local");
  assert.equal(installedPlugins(f.env).length, 0); assert.equal(installedPlugins(f.a).length, 2); assert.equal(installedPlugins(f.b).length, 2);
  const oldA = installedPluginRoot(f.a, "consumer"), oldBase = installedPluginRoot(f.b, "base");
  f.plugin("base", "2.0.0"); f.plugin("consumer", "2.0.0", [{ name: "base", marketplace: "company", version: "^2.0.0" }]);
  await updateInstalledPlugin(f.a, "consumer", { ...ctx, confirm: async () => {
    assert.equal(f.version(f.a, "consumer"), "1.0.0"); assert.equal(f.version(f.a, "base"), "1.0.0"); return true;
  } });
  assert.equal(f.version(f.a, "consumer"), "2.0.0"); assert.equal(f.version(f.a, "base"), "2.0.0");
  assert.equal(f.version(f.b, "consumer"), "1.0.0"); assert.equal(f.version(f.b, "base"), "1.0.0"); assert.equal(installedPlugins(f.env).length, 0);
  assert.match(readFileSync(join(oldA, "skills/main/SKILL.md"), "utf8"), /1.0.0/); assert.match(readFileSync(join(oldBase, "skills/main/SKILL.md"), "utf8"), /1.0.0/);
  assert.equal(installedPlugins({ ...f.a, TALOS_PLUGIN_PROJECT_TRUSTED: "0" }).length, 0);
});
test("a scoped dependency incompatible with another consumer rolls back every pin; concurrent override changes remain intact", async () => {
  const f = fixture(), ctx = { cwd: f.cwd, signal: f.signal, confirm: async () => true };
  f.plugin("base", "1.0.0"); const consumer = f.plugin("consumer", "1.0.0", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  const legacy = f.plugin("legacy", "1.0.0", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  await refreshMarketplace(f.env, f.catalog, f.signal); await installPluginPlan(f.a, consumer, true, "consumer@company", ctx, true, "project"); await installPluginPlan(f.a, legacy, true, "legacy@company", ctx, true, "project");
  const file = join(f.a.TALOS_PLUGIN_PROJECT!, ".talos/plugins.json"), previous = readFileSync(file, "utf8");
  f.plugin("base", "2.0.0"); f.plugin("consumer", "2.0.0", [{ name: "base", marketplace: "company", version: "^2.0.0" }]);
  await assert.rejects(updateInstalledPlugin(f.a, "consumer", ctx), /Grafo plugin incompatibile/);
  assert.equal(readFileSync(file, "utf8"), previous);
  await assert.rejects(updateInstalledPlugin(f.a, "consumer", { ...ctx, confirm: async action => {
    if (action === "plugin_dependencies") { const data = JSON.parse(readFileSync(file, "utf8")); data.plugins.legacy.enabled = false; writeFileSync(file, JSON.stringify(data)); }
    return true;
  } }), /scope plugin cambiato/);
  assert.equal(f.version(f.a, "consumer"), "1.0.0"); assert.equal(f.version(f.a, "base"), "1.0.0");
  assert.equal(installedPlugins(f.a).find(record => record.name === "legacy")!.enabled, false);
});
test("a source changed during update approval cannot become the approved version in user or project scope", async () => {
  for (const scope of ["user", "project"] as const) {
    const f = fixture(), env = scope === "project" ? f.a : f.env, ctx = { cwd: f.cwd, signal: f.signal, confirm: async () => true };
    const consumer = f.plugin("consumer", "1.0.0"); await refreshMarketplace(f.env, f.catalog, f.signal);
    await installPluginPlan(env, consumer, true, "consumer@company", ctx, false, scope === "project" ? "project" : undefined);
    const old = installedPluginRoot(env, "consumer"); f.plugin("consumer", "2.0.0");
    await assert.rejects(updateInstalledPlugin(env, "consumer", { ...ctx, confirm: async action => {
      if (action === "plugin_update") writeFileSync(join(consumer, "skills/main/SKILL.md"), "Unreviewed replacement"); return true;
    } }), /Sorgente plugin cambiata/);
    assert.equal(installedPluginRoot(env, "consumer"), old);
    assert.equal(installedPlugins(pluginScopeView(f.a, "user")).length, scope === "user" ? 1 : 0);
  }
});

test("scope-only disabled plugins enable their complete graph and remove in their selected scope", async () => {
  const { ToolRegistry } = await import("../src/tools/registry.js");
  const { ExtensionHost } = await import("../src/extensions/loader.js");
  const { PluginRuntime } = await import("../src/plugins/runtime.js");
  const { registerPluginTools } = await import("../src/tools/plugin-tools.js");
  const f = fixture(), cwd = f.a.TALOS_PLUGIN_PROJECT!, ctx = { cwd, signal: f.signal, confirm: async () => true };
  f.plugin("base", "1.0.0"); const root = f.plugin("consumer", "1.0.0", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  await refreshMarketplace(f.env, f.catalog, f.signal);
  await installPluginPlan(f.a, root, false, "consumer@company", ctx, false, "project");
  assert.equal(installedPlugins(f.a).length, 1);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd), runtime = new PluginRuntime(host, tools, f.a, cwd);
  registerPluginTools(tools, f.a, { runtime, refreshSkills() {} });
  try {
    const manage = tools.get("plugin_manage")!;
    const invalid = await manage.handler({ name: "consumer", action: "enable", scope: "invalid" }, ctx) as { isError?: boolean };
    assert.equal(invalid.isError, true); assert.equal(installedPlugins(f.a)[0]!.enabled, false);
    const enabled = await manage.handler({ name: "consumer", action: "enable" }, ctx) as { isError?: boolean };
    assert.notEqual(enabled.isError, true); assert.equal(installedPlugins(f.a).length, 2);
    assert.ok(installedPlugins(f.a).every(row => row.enabled && row.scope === "project"));
    assert.equal(installedPlugins(f.env).length, 0);
    const removed = await manage.handler({ name: "consumer", action: "remove" }, ctx) as { isError?: boolean };
    assert.notEqual(removed.isError, true); assert.equal(installedPlugins(f.a).some(row => row.name === "consumer"), false);
    assert.equal(installedPlugins(f.env).length, 0);
  } finally { runtime.close(); }
});
