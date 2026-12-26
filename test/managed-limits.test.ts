import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertMinimumVersion, governedConfig, managedPolicy, permittedModel } from "../src/core/managed-policy.js";
import { strictestPolicy } from "../src/core/policy-merge.js";
import type { CompletionRequest, Provider } from "../src/core/types.js";
import { installPluginPlan } from "../src/plugins/install-plan.js";
import { permittedMarketplace } from "../src/plugins/marketplace-policy.js";
import { marketplaceEntries, refreshMarketplace } from "../src/plugins/marketplaces.js";
import { effortWithin, withEffortCap } from "../src/providers/effort-cap.js";

function company(t: TestContext, policy: unknown) {
  const root = mkdtempSync(join(tmpdir(), "managed-limits-")), file = join(root, "managed.json");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "config"));
  const change = (next: unknown): void => writeFileSync(file, JSON.stringify(next));
  change(policy);
  return { root, change, env: { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_MANAGED_PERMISSIONS: file } as NodeJS.ProcessEnv };
}

test("a denied model stays denied even when it is also allowed or written differently", t => {
  const { env } = company(t, { allowedModels: ["openai/*"], deniedModels: ["openai/gpt-5*"] });
  assert.equal(permittedModel(env, "openai/gpt-4.1"), true);
  for (const model of ["openai/gpt-5", "openai/GPT-5.4", "anthropic/claude-opus-5"]) assert.equal(permittedModel(env, model), false, model);
});

test("the effort cap lowers requests, keeps lower ones and covers the choice left to the model", async () => {
  const model = "anthropic/claude-opus-5";
  assert.equal(effortWithin(model, "max", "medium"), "medium");
  assert.equal(effortWithin(model, "low", "medium"), "low");
  assert.equal(effortWithin(model, undefined, "medium"), "medium");
  assert.equal(effortWithin(model, undefined, "high"), undefined);
  assert.equal(effortWithin(model, "max", undefined), "max");
  assert.equal(effortWithin(model, "max", "minimal"), "low");
  assert.equal(effortWithin("local/unknown", "max", "low"), "low");
  const seen: (string | undefined)[] = [];
  const provider: Provider = { id: "anthropic", models: ["claude-opus-5"], async complete(request) { seen.push(request.effort); return { text: "", toolCalls: [], stopReason: "end" }; } };
  const capped = withEffortCap(provider, () => "low");
  await capped.complete({ model: "claude-opus-5", effort: "xhigh" } as CompletionRequest);
  assert.deepEqual(seen, ["low"]);
  assert.deepEqual(capped.models, ["claude-opus-5"]);
});

test("the setting shown to the user follows the cap", t => {
  const { env } = company(t, { maxEffort: "medium" });
  assert.equal(governedConfig(env, { permMode: "normal", fusion: undefined, effort: "max" }).effort, "medium");
  assert.equal(governedConfig(env, { permMode: "normal", fusion: undefined, effort: "" }).effort, "");
});

test("an old Talos is refused with the way out", t => {
  const { env } = company(t, { minimumVersion: "1.10.0" });
  assert.doesNotThrow(() => assertMinimumVersion(env, "1.10.0"));
  for (const version of ["1.9.9", "0.1.30", "dev"]) assert.throws(() => assertMinimumVersion(env, version), /1\.10\.0.*talos update/, version);
});

test("two policies keep the strictest value of each field", t => {
  const first = company(t, { deniedModels: ["a/*"], maxEffort: "high", minimumVersion: "1.9.0", allowedMarketplaces: ["acme/*"] });
  const second = company(t, { deniedModels: ["b/*"], maxEffort: "low", minimumVersion: "1.10.0", allowedMarketplaces: ["acme/one"] });
  for (const merged of [strictestPolicy(managedPolicy(first.env), managedPolicy(second.env)), strictestPolicy(managedPolicy(second.env), managedPolicy(first.env))]) {
    assert.deepEqual([...merged.deniedModels!].sort(), ["a/*", "b/*"]);
    assert.equal(merged.maxEffort, "low");
    assert.equal(merged.minimumVersion, "1.10.0");
    assert.equal(permittedMarketplace({}, "acme/one", "/", merged), true);
    assert.equal(permittedMarketplace({}, "acme/two", "/", merged), false);
  }
});

test("wrong values name the field", t => {
  for (const [policy, field] of [[{ maxEffort: "tanto" }, "maxEffort"], [{ minimumVersion: "latest" }, "minimumVersion"], [{ deniedModels: "x" }, "deniedModels"], [{ allowedMarketplaces: [1] }, "allowedMarketplaces"]] as const)
    assert.throws(() => managedPolicy(company(t, policy).env), new RegExp("controlla " + field));
});

test("the address of a marketplace is recognised in all its forms", t => {
  const { env } = company(t, { allowedMarketplaces: ["Acme/tools", "https://git.example.com/team/*"] });
  for (const source of ["acme/tools", "https://github.com/acme/tools.git", "https://github.com/ACME/tools#main", "https://git.example.com/team/x.git"]) assert.equal(permittedMarketplace(env, source, "/"), true, source);
  for (const source of ["acme/other", "https://git.example.com/other/x", "https://git.example.com/team/../other", "https://git.example.com.evil.net/team/x", "https://u:p@github.com/acme/tools", "/tmp"]) assert.equal(permittedMarketplace(env, source, "/"), false, source);
});

test("plugins from elsewhere are refused at installation and vanish from the catalogues", async t => {
  const { env, root, change } = company(t, {}), catalog = join(root, "catalog"), plugin = join(catalog, "one");
  mkdirSync(join(catalog, ".claude-plugin"), { recursive: true }); mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
  writeFileSync(join(catalog, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "shop", plugins: [{ name: "one", source: "./one" }] }));
  writeFileSync(join(plugin, ".claude-plugin/plugin.json"), JSON.stringify({ name: "one", version: "1.0.0" }));
  const signal = new AbortController().signal, ctx = { cwd: root, env, signal, sessionId: "s", confirm: async () => true };
  await refreshMarketplace(env, catalog, signal);
  assert.equal(marketplaceEntries(env).length, 1);
  change({ allowedMarketplaces: ["acme/*"] });
  assert.equal(marketplaceEntries(env).length, 0);
  await assert.rejects(refreshMarketplace(env, catalog, signal), /regole aziendali/);
  for (const source of ["one@shop", plugin]) await assert.rejects(installPluginPlan(env, plugin, true, source, ctx), /regole aziendali/);
  change({ allowedMarketplaces: [catalog] });
  assert.equal((await installPluginPlan(env, plugin, true, "one@shop", ctx)).name, "one");
});
