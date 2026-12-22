import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { optionalPluginDependencies, pluginEngineError, pluginEngines } from "../src/plugins/plugin-engines.js";
import { inspectPlugin, type PluginDescriptor } from "../src/plugins/manifest.js";
import { resolvePluginDependencies } from "../src/plugins/dependencies.js";
import type { InstalledPlugin } from "../src/plugins/store.js";

test("plugin-engines: engines.talos vincola la versione, engines.claude-code diventa un avviso", () => {
  const warnings: string[] = [];
  assert.deepEqual(pluginEngines({ talos: ">=0.1.20", "claude-code": "^2.1.300", altro: 3 }, warnings), { talos: ">=0.1.20", "claude-code": "^2.1.300" });
  assert.equal(warnings.length, 1);
  pluginEngines({ "claude-code": "^2.1.300" }, warnings);
  assert.match(warnings.at(-1)!, /engines\.talos/);
  assert.equal(pluginEngineError({ talos: ">=0.1.20 <0.2.0" }, "0.1.25"), undefined);
  assert.match(pluginEngineError({ talos: "^0.2.0" }, "0.1.25")!, /richiede Talos \^0\.2\.0/);
  assert.equal(pluginEngineError({ "claude-code": "^9.0.0" }, "0.1.25"), undefined);
  assert.equal(pluginEngineError({ talos: "^9.0.0" }, "dev"), undefined);
});

test("plugin-engines: optionalDependencies nel manifest e nel grafo non bloccano il caricamento", () => {
  assert.deepEqual(optionalPluginDependencies(["extra@market", { name: "lint", version: "^1.0.0" }]), [{ name: "extra", optional: true, marketplace: "market" }, { name: "lint", optional: true, version: "^1.0.0" }]);
  assert.throws(() => optionalPluginDependencies("extra"), /lista/);
  const root = mkdtempSync(join(tmpdir(), "plugin-engines-"));
  mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "skills", "uno"), { recursive: true });
  writeFileSync(join(root, "skills", "uno", "SKILL.md"), "---\nname: uno\ndescription: prova\n---\ncorpo\n");
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "base", version: "1.0.0", engines: { talos: ">=0.1.0" }, dependencies: ["core"], optionalDependencies: ["extra", "core"] }));
  const descriptor = inspectPlugin(root);
  assert.deepEqual(descriptor.engines, { talos: ">=0.1.0" });
  assert.deepEqual(descriptor.dependencies, [{ name: "core" }, { name: "extra", optional: true }]);
  const record = (name: string): InstalledPlugin => ({ name, enabled: true, source: name, installedAt: 0, options: {} });
  const plugin = (name: string, dependencies: PluginDescriptor["dependencies"]): PluginDescriptor => ({ ...descriptor, name, dependencies });
  const graph: Record<string, PluginDescriptor> = { base: plugin("base", descriptor.dependencies), core: plugin("core", []), extra: plugin("extra", []) };
  const withoutExtra = resolvePluginDependencies([record("base"), record("core")], name => graph[name]!);
  assert.deepEqual(withoutExtra.ordered.map(entry => entry.record.name), ["core", "base"]);
  assert.equal(withoutExtra.errors.size, 0);
  const withExtra = resolvePluginDependencies([record("base"), record("core"), record("extra")], name => graph[name]!);
  assert.deepEqual(withExtra.ordered.map(entry => entry.record.name), ["core", "extra", "base"]);
  const withoutCore = resolvePluginDependencies([record("base"), record("extra")], name => graph[name]!);
  assert.match(withoutCore.errors.get("base")!, /core/);
});
