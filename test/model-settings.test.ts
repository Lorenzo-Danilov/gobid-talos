import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextWindowFor } from "../src/core/compaction.js";
import { maxInputFor, resolveMaxTokens } from "../src/core/model-limits.js";
import { listPrice } from "../src/core/run-budget.js";
import { estimatedCost } from "../src/core/turn-metrics.js";
import type { CompletionRequest } from "../src/core/types.js";
import { parseModelCatalog } from "../src/providers/model-catalog.js";
import { modelEfforts } from "../src/providers/model-effort.js";
import { withModelSettings } from "../src/providers/model-settings.js";
import { _resetModelRegistry } from "../src/providers/model-registry.js";
import { modelCapabilities } from "../src/providers/models-dev.js";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";
import { defaultRegistry } from "../src/providers/registry.js";

type After = { after(run: () => void): void };
const VARIABLES = ["TALOS_CONFIG_DIR", "TALOS_NO_GLOBAL_CONFIG", "TALOS_MODELS_DEV"];

function setup(t: After, models: unknown, more: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), "model-settings-")), before = VARIABLES.map(name => [name, process.env[name]] as const);
  writeFileSync(join(root, "config.json"), JSON.stringify({ models, ...more }));
  delete process.env["TALOS_NO_GLOBAL_CONFIG"];
  Object.assign(process.env, { TALOS_CONFIG_DIR: root, TALOS_MODELS_DEV: "0" });
  _resetModelRegistry();
  t.after(() => { rmSync(root, { recursive: true, force: true }); _resetModelRegistry(); for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  return { root, env: { TALOS_CONFIG_DIR: root, TALOS_MODELS_DEV: "0" } as NodeJS.ProcessEnv };
}

async function body(t: After, id: string, base: string, req: Partial<CompletionRequest>, env: NodeJS.ProcessEnv): Promise<Record<string, unknown>> {
  const original = globalThis.fetch, bodies: Record<string, unknown>[] = [];
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (_url: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return new Response("data: [DONE]\n\n"); }) as unknown as typeof fetch;
  await new OpenAICompatProvider(id, id, base, "k", [], {}, "compatible", env).complete({ system: "", messages: [], tools: [], maxTokens: 0, signal: new AbortController().signal, ...req } as CompletionRequest);
  globalThis.fetch = original;
  return bodies[0]!;
}

test("window and answer length follow the setting, with or without the service name", t => {
  setup(t, { "ditta/interno": { contextWindow: "256k", maxOutput: 9000 }, "altra/interno": { contextWindow: 100000 }, "ditta/a/b": { contextWindow: 50000 } });
  assert.deepEqual([contextWindowFor("ditta/interno"), contextWindowFor("altra/interno"), contextWindowFor("interno"), contextWindowFor("a/b")], [256000, 100000, 100000, 50000]);
  assert.equal(contextWindowFor("interno", 70000), 70000);
  assert.deepEqual([resolveMaxTokens(0, "interno"), resolveMaxTokens(500, "interno"), resolveMaxTokens(0, "altro")], [9000, 500, 16384]);
});

test("a setting completes the public list and replaces only what it says", t => {
  const { env } = setup(t, { "claude-code/m": { contextWindow: 9, price: { input: 1 } }, "nuovo/x": { maxOutput: 7 } });
  const catalog = withModelSettings(parseModelCatalog({ anthropic: { models: { m: { limit: { context: 5, input: 4, output: 3 }, cost: { input: 9, output: 8 } }, z: { limit: { context: 1 } } } } }), env);
  const known = catalog.get("anthropic/m")!;
  assert.deepEqual([known.context, known.inputLimit, known.outputLimit, known.cost], [9, undefined, 3, { input: 1, output: 8 }]);
  assert.deepEqual([catalog.get("anthropic/z")!.context, catalog.get("nuovo/x")!.outputLimit, catalog.list("nuovo").length], [1, 7, 1]);
  assert.equal(modelCapabilities("nuovo/x", env)!.outputLimit, 7); assert.equal(maxInputFor("nuovo/x"), Number.POSITIVE_INFINITY);
});

test("contract prices drive both the spending limit and the estimate", async t => {
  const { env } = setup(t, { "ditta/m": { price: { input: 2, output: 10, cacheRead: 0.5 } } });
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
  assert.equal(await listPrice(env, "ditta/m", 1_000_000, 100_000), 3);
  assert.equal(await listPrice(env, "ditta/altro", 1, 1), undefined);
  assert.equal(estimatedCost(env, "ditta/m", { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 1_000_000 }), 2.5);
});

test("temperature, extra fields and reasoning reach the service, protected fields do not", async t => {
  const { env } = setup(t, { "ditta/m": { temperature: 0, efforts: ["low", "high", "boh"], sendAs: "interno-7", params: { top_p: 0.9, model: "x", Messages: [], tools: [], provider: {}, stream: false, plugins: [] } } });
  assert.deepEqual(modelEfforts("ditta/m"), ["", "low", "high"]);
  const sent = await body(t, "ditta", "https://llm.ditta.example/v1", { model: "m", effort: "high" }, env);
  assert.deepEqual([sent["model"], sent["temperature"], sent["top_p"], sent["reasoning_effort"], sent["stream"], "provider" in sent, "plugins" in sent, "Messages" in sent], ["interno-7", 0, 0.9, "high", true, false, false, false]);
  const other = await body(t, "ditta", "https://llm.ditta.example/v1", { model: "m", effort: "medium" }, env);
  assert.equal("reasoning_effort" in other, false);
  const plain = await body(t, "ditta", "https://llm.ditta.example/v1", { model: "altro", effort: "high" }, env);
  assert.deepEqual([plain["model"], "temperature" in plain, "reasoning_effort" in plain], ["altro", false, false]);
});

test("a short name finds its model and company rules look at the name really sent", t => {
  const { root, env } = setup(t, { "openai/o3": { alias: "veloce" }, "openai/o4-mini": { sendAs: "vietato-9" } });
  const registry = (more: NodeJS.ProcessEnv = {}) => defaultRegistry({ ...env, OPENAI_API_KEY: "k", ...more }, { detectOAuth: false });
  assert.deepEqual([registry().resolve("veloce")?.provider.id, registry().resolve("veloce")?.modelId], ["openai", "o3"]);
  assert.ok(registry().resolve("openai/o4-mini"));
  const managed = join(root, "azienda.json"); writeFileSync(managed, JSON.stringify({ allowedModels: ["openai/o*"] }));
  const governed = registry({ TALOS_MANAGED_PERMISSIONS: managed });
  assert.ok(governed.resolve("veloce")); assert.equal(governed.resolve("openai/o4-mini"), null);
});
