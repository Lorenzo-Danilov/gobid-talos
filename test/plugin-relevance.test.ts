import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "../src/core/types.js";
import { refreshMarketplace } from "../src/plugins/marketplaces.js";
import { pluginRelevance, relevantPlugins, sessionSignals, SUGGEST_AGAIN_MS } from "../src/plugins/relevance.js";
import { pluginSuggestionNotice, suggestedPlugins } from "../src/tui/plugin-suggestion.js";

const call = (name: string, input: Record<string, unknown>): Message => ({ role: "assistant", content: [{ type: "tool_call", id: name, name, input }] }) as Message;
function folder(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), "talos-relevance-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const reasons = (signals: Record<string, unknown>, history: readonly Message[], cwd: string) => relevantPlugins([{ label: "aiuto-terraform", relevance: { signals } }], sessionSignals(history, cwd)).map(item => [item.topic, item.reason]);

test("each signal is matched against what happened in the chat", t => {
  const root = folder(t), infra = join(root, "infra", "rete");
  mkdirSync(infra, { recursive: true }); mkdirSync(join(root, ".git"));
  writeFileSync(join(infra, "package.json"), '{"dependencies":{"@acme/sdk":"1"}}');
  const run = call("bash", { command: "sudo TF_LOG=1 terraform plan && curl https://Registry.Terraform.io/v1" }), read = call("execute", { mode: "call", tool: "read_file", args: { path: "package.json" } });
  assert.deepEqual(reasons({ cwd: ["infra"] }, [], infra), [["Aiuto Terraform", "folder"]]);
  assert.deepEqual(reasons({ cwd: ["altro/**"] }, [], infra), []);
  assert.deepEqual(reasons({ cli: ["terraform"] }, [run], infra), [["Aiuto Terraform", "command"]]);
  assert.deepEqual(reasons({ cli: ["curl"] }, [run], infra), []);
  assert.deepEqual(reasons({ hosts: ["registry.terraform.io"] }, [run], infra), [["Aiuto Terraform", "host"]]);
  assert.deepEqual(reasons({ filesRead: ["**/Package.json"] }, [read], infra), [["Aiuto Terraform", "file"]]);
  assert.deepEqual(reasons({ manifestDeps: [{ file: "package\\.json$", pattern: "@acme/sdk" }] }, [read], infra), [["Aiuto Terraform", "dependency"]]);
  assert.deepEqual(reasons({ manifestDeps: [{ file: "(", pattern: "x" }] }, [read], infra), []);
});

test("entries without signals or over the limits are ignored", () => {
  assert.equal(pluginRelevance({ topic: "x" }), undefined);
  assert.equal(pluginRelevance({ signals: { cli: Array(11).fill("a") } }), undefined);
  assert.equal(pluginRelevance({ topic: "x".repeat(65), signals: { cli: ["a"] } }), undefined);
  assert.equal(pluginRelevance(undefined), undefined);
});

test("a plugin of a saved catalog is suggested once a week, at most three times, and can be turned off", async t => {
  const root = folder(t), market = join(root, "catalogo"), plugin = join(market, "plugins", "terra"), env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_MANAGED_PERMISSIONS: join(root, "managed.json") };
  mkdirSync(join(plugin, ".claude-plugin"), { recursive: true }); mkdirSync(join(market, ".claude-plugin"));
  writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "terra", version: "1.0.0", description: "Prova" }));
  writeFileSync(join(market, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "azienda", plugins: [{ name: "terra", source: "./plugins/terra", relevance: { topic: "Terraform", signals: { cli: ["terraform"] } } }] }));
  await refreshMarketplace(env, market, new AbortController().signal, undefined, root);
  const harness = { env, config: { cwd: root }, session: { history: () => [call("bash", { command: "terraform plan" })] } }, now = Date.now();
  assert.deepEqual(suggestedPlugins(harness).map(item => item.entry.label), ["terra"]);
  assert.match(pluginSuggestionNotice(harness, now) ?? "", /Terraform.*terra.*\/plugins/);
  assert.equal(pluginSuggestionNotice(harness, now + 1000), undefined);
  assert.ok(pluginSuggestionNotice(harness, now + SUGGEST_AGAIN_MS));
  assert.ok(pluginSuggestionNotice(harness, now + 2 * SUGGEST_AGAIN_MS));
  assert.equal(pluginSuggestionNotice(harness, now + 3 * SUGGEST_AGAIN_MS), undefined);
  assert.deepEqual(suggestedPlugins({ ...harness, env: { ...env, TALOS_PLUGIN_SUGGESTIONS: "0" } }), []);
  assert.deepEqual(suggestedPlugins({ ...harness, session: { history: () => [] } }), []);
});
