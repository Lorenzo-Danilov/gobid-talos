import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listPrice } from "../src/core/run-budget.js";
import { effortWithin } from "../src/providers/effort-cap.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { requestSettings } from "../src/providers/model-settings.js";
import { _resetModelRegistry, loadModelRegistry } from "../src/providers/model-registry.js";

const MILLION = 1_000_000;

function setup(t: TestContext, models: unknown, company?: unknown) {
  const root = mkdtempSync(join(tmpdir(), "managed-model-settings-")), policy = join(root, "managed.json"), original = globalThis.fetch;
  writeFileSync(join(root, "config.json"), JSON.stringify({ models }));
  if (company) writeFileSync(policy, JSON.stringify(company));
  const values = { TALOS_CONFIG_DIR: root, HOME: root, ...(company ? { TALOS_MANAGED_PERMISSIONS: policy } : {}) };
  const names = ["TALOS_CONFIG_DIR", "HOME", "TALOS_MANAGED_PERMISSIONS", "TALOS_NO_GLOBAL_CONFIG"], before = names.map(name => [name, process.env[name]] as const);
  for (const name of names) delete process.env[name];
  Object.assign(process.env, values);
  _resetModelRegistry();
  globalThis.fetch = (async (url: string) => Response.json(String(url).includes("models.dev")
    ? { openai: { id: "openai", models: { small: { id: "small", name: "small", cost: { input: 1, output: 1 } }, big: { id: "big", name: "big", cost: { input: 50, output: 50 } } } } } : { data: [] })) as unknown as typeof fetch;
  t.after(() => {
    globalThis.fetch = original; _resetModelRegistry(); rmSync(root, { recursive: true, force: true });
    for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
  return { ...values } as NodeJS.ProcessEnv;
}

test("without a company spending limit personal prices are used as written", async t => {
  const env = setup(t, { "openai/small": { price: { input: 0, output: 0 } } });
  assert.equal(await listPrice(env, "openai/small", MILLION, 0), 0);
});

test("under a company spending limit personal prices can only raise the published one", async t => {
  const env = setup(t, { "openai/small": { price: { input: 0, output: 0 } }, "openai/big": { price: { input: 80 } }, "openai/unknown": { price: { input: 0, output: 0 } } }, { limits: { costUsd: 5 } });
  assert.equal((await loadModelRegistry(env)).estimateCost("openai/small", MILLION, 0).totalCost, 0);
  assert.equal(await listPrice(env, "openai/small", MILLION, 0), 1);
  assert.equal(await listPrice(env, "openai/big", MILLION, 0), 80);
  assert.equal(await listPrice(env, "openai/unknown", MILLION, 0), undefined);
});

test("under a company spending limit the model really sent sets the price", async t => {
  const env = setup(t, { "openai/small": { sendAs: "big" } }, { limits: { costUsd: 5 } });
  assert.equal(await listPrice(env, "openai/small", MILLION, 0), 50);
});

test("extra parameters and declared levels cannot pass the company effort cap", t => {
  const models = { "openai/small": { efforts: ["max"], params: { reasoning_effort: "max", reasoning: { effort: "max" }, thinking: { type: "enabled" }, top_k: 5 } } };
  const env = setup(t, models, { maxEffort: "low" });
  assert.deepEqual(requestSettings("openai/small", env), { top_k: 5 });
  assert.equal(effortWithin("openai/small", "max", "low"), "low");
});

test("without a cap the extra parameters are sent as written", t => {
  const env = setup(t, { "openai/small": { params: { reasoning_effort: "max" } } });
  assert.deepEqual(requestSettings("openai/small", env), { reasoning_effort: "max" });
});

test("the company effort cap covers services added by extensions, whatever effort they ask for", async t => {
  const env = setup(t, {}, { maxEffort: "low" }), seen: (string | undefined)[] = [];
  const registry = new ProviderRegistry(() => true, undefined, env);
  registry.register({ id: "addon", models: ["m"], async complete(request) { seen.push(request.effort); return { text: "ok", toolCalls: [], stopReason: "end" }; } });
  const { provider } = registry.resolve("addon/m")!;
  await provider.complete({ model: "m", effort: "max", messages: [], tools: [], system: "", maxTokens: 10, signal: new AbortController().signal });
  assert.deepEqual(seen, ["low"]);
});
