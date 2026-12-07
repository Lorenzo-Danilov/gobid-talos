import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshMarketplace } from "../src/plugins/marketplaces.js";
import { installPluginPlan } from "../src/plugins/install-plan.js";
import { installedPlugins, installedPluginRoot, updatePlugin } from "../src/plugins/store.js";
import { updateInstalledPlugin } from "../src/plugins/update.js";
import { inspectPlugin } from "../src/plugins/manifest.js";

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "plugin-transaction-")), catalog = join(cwd, "catalog"), signal = new AbortController().signal;
  mkdirSync(join(catalog, ".claude-plugin"), { recursive: true });
  writeFileSync(join(catalog, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "company", plugins: ["base", "consumer", "legacy"].map(name => ({ name, source: "./" + name })) }));
  return { cwd, catalog, signal, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0" } };
}
function plugin(catalog: string, name: string, version: string, dependencies: unknown[] = []) {
  const root = join(catalog, name); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "skills/main"), { recursive: true });
  writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name, version, dependencies }));
  writeFileSync(join(root, "skills/main/SKILL.md"), `---\nname: main\ndescription: Main\n---\nVERSION ${version}`); return root;
}
test("root and dependency upgrades commit together, preserve old versions and reject broken dependents", async () => {
  const f = fixture(), ctx = { ...f, confirm: async () => true };
  plugin(f.catalog, "base", "1.0.0"); const consumer = plugin(f.catalog, "consumer", "1.0.0", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  const legacy = plugin(f.catalog, "legacy", "1.0.0", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  await refreshMarketplace(f.env, f.catalog, f.signal);
  await installPluginPlan(f.env, consumer, true, "consumer@company", ctx); await installPluginPlan(f.env, legacy, true, "legacy@company", ctx);
  const oldConsumer = installedPluginRoot(f.env, "consumer"), oldBase = installedPluginRoot(f.env, "base");
  plugin(f.catalog, "base", "2.0.0"); plugin(f.catalog, "consumer", "2.0.0", [{ name: "base", marketplace: "company", version: "^2.0.0" }]);
  await assert.rejects(updateInstalledPlugin(f.env, "consumer", ctx), /Grafo plugin incompatibile/);
  assert.equal(installedPluginRoot(f.env, "consumer"), oldConsumer); assert.equal(installedPluginRoot(f.env, "base"), oldBase);
  updatePlugin(f.env, "legacy", { enabled: false });
  await updateInstalledPlugin(f.env, "consumer", { ...ctx, confirm: async () => {
    assert.equal(inspectPlugin(installedPluginRoot(f.env, "base")).version, "1.0.0");
    assert.equal(inspectPlugin(installedPluginRoot(f.env, "consumer")).version, "1.0.0"); return true;
  } });
  assert.equal(inspectPlugin(installedPluginRoot(f.env, "base")).version, "2.0.0");
  assert.equal(inspectPlugin(installedPluginRoot(f.env, "consumer")).version, "2.0.0");
  assert.match(readFileSync(join(oldConsumer, "skills/main/SKILL.md"), "utf8"), /1.0.0/);
  assert.match(readFileSync(join(oldBase, "skills/main/SKILL.md"), "utf8"), /1.0.0/);
});
test("source or catalog changes during approval never publish a partial dependency graph", async () => {
  const f = fixture(); plugin(f.catalog, "base", "1.0.0");
  const consumer = plugin(f.catalog, "consumer", "1.0.0", [{ name: "base", marketplace: "company" }]);
  await refreshMarketplace(f.env, f.catalog, f.signal);
  await assert.rejects(installPluginPlan(f.env, consumer, true, "consumer@company", { ...f, confirm: async () => {
    writeFileSync(join(consumer, "skills/main/SKILL.md"), "Changed after preview"); return true;
  } }), /cambiata/);
  assert.equal(installedPlugins(f.env).length, 0);
  plugin(f.catalog, "consumer", "1.0.0", [{ name: "base", marketplace: "company" }]);
  await installPluginPlan(f.env, consumer, true, "consumer@company", { ...f, confirm: async () => true });
  const oldRoot = installedPluginRoot(f.env, "consumer");
  plugin(f.catalog, "base", "2.0.0"); plugin(f.catalog, "consumer", "2.0.0", [{ name: "base", marketplace: "company", version: "^2.0.0" }]);
  await assert.rejects(updateInstalledPlugin(f.env, "consumer", { ...f, confirm: async action => {
    if (action === "plugin_dependencies") updatePlugin(f.env, "consumer", { enabled: false }); return true;
  } }), /Catalogo plugin cambiato/);
  assert.equal(installedPluginRoot(f.env, "consumer"), oldRoot);
  assert.equal(inspectPlugin(installedPluginRoot(f.env, "base")).version, "1.0.0");
  assert.equal(installedPlugins(f.env).find(record => record.name === "consumer")!.enabled, false);
});
