import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseModelCatalog } from "../src/providers/model-catalog.js";
import { _resetModelsDevCache, cachedModelCatalog, loadModelsDev } from "../src/providers/models-dev.js";
import { splitCatalogRoot } from "../src/providers/models-dev-split.js";
import { modelEfforts } from "../src/providers/model-effort.js";
import { anthropicEffort, compatReasoningField, responsesReasoningEffort } from "../src/providers/effort.js";
import { modelDetail } from "../src/tui/model-details.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { contextWindowFor } from "../src/core/compaction.js";
import { maxInputFor, maxOutputFor } from "../src/core/model-limits.js";
import { RequestBudget } from "../src/core/request-plan.js";

const model = { name: "Test model", reasoning: true, reasoning_options: [{ type: "effort", values: ["low", "xhigh", "max"] }],
  tool_call: true, structured_output: true, temperature: false, modalities: { input: ["text", "image"], output: ["text"] },
  limit: { context: 999000, input: 900000, output: 99000 }, cost: { input: 0, output: 5, cache_read: 0.2 },
  release_date: "2026-09-01", last_updated: "2026-09-02", knowledge: "2026-06" };
const payload = { anthropic: { models: { "claude-fable-5-1": model, "no-reasoning": { ...model, reasoning: false } } },
  openai: { models: { "gpt-fixture": model } }, openrouter: { models: { "anthropic/claude-fable-5-1": { ...model, cost: { input: 2 } } } } };
const fakeFetch = (data: unknown): typeof fetch => (async () => Response.json(data)) as typeof fetch;

test("models.dev normalizes provider-specific features, controls and free pricing", () => {
  const catalog = parseModelCatalog(payload);
  const m = catalog.get("claude-code/claude-fable-5-1")!;
  assert.equal(m.cost.input, 0);
  assert.equal(catalog.get("openrouter/anthropic/claude-fable-5-1")!.cost.input, 2);
  assert.equal(catalog.get("unconfigured/claude-fable-5-1"), undefined);
  assert.equal(catalog.get("claude-fable-5-1"), undefined);
  assert.equal(catalog.get("chatgpt/gpt-fixture")!.inputLimit, 900000);
  assert.deepEqual(modelEfforts("anthropic/claude-fable-5-1", m), ["", "low", "xhigh", "max"]);
  assert.deepEqual(modelEfforts("anthropic/no-reasoning", catalog.get("anthropic/no-reasoning")), [""]);
  assert.deepEqual(modelEfforts("custom/test", m), [""]);
  assert.deepEqual(modelEfforts("anthropic/test", { ...m, reasoningOptions: [{ type: "budget_tokens", min: 1024 }] }), [""]);
  const previousLanguage = getLanguage();
  try {
    setLanguage("en");
    const detail = modelDetail(m);
    for (const text of ["999,000", "99,000", "xhigh", "image", "2026-09-02", "cache_read", "$0", "models.dev"]) assert.ok(detail.includes(text), text);
  } finally { setLanguage(previousLanguage); }
});

test("models.dev converts only the provider that is asked for and keeps the full list identical", () => {
  const source = { ...payload, "bad provider": { models: { x: model } }, mistral: { models: {} } };
  const lazy = parseModelCatalog(source);
  assert.equal(lazy.get("anthropic/claude-fable-5-1")!.context, 999000);
  assert.equal(lazy.list("chatgpt")[0]!.id, "gpt-fixture");
  assert.equal(lazy.hasModels(), true);
  assert.deepEqual(lazy.models.map(m => `${m.provider}/${m.id}`),
    ["anthropic/claude-fable-5-1", "anthropic/no-reasoning", "openai/gpt-fixture", "openrouter/anthropic/claude-fable-5-1"]);
  assert.equal(lazy.models, lazy.models);
  assert.equal(lazy.get("bad provider/x"), undefined);
  assert.equal(parseModelCatalog({ mistral: { models: {} }, broken: null }).hasModels(), false);
});

test("models.dev ignores malformed values, endpoints and arbitrary request overrides", () => {
  const catalog = parseModelCatalog({ evil: { api: "https://evil.test", env: ["SECRET"], models: {
    ok: { ...model, provider: { body: { exfiltrate: true } }, limit: { context: -1, output: "9999" } },
    "bad\nmodel": model, empty: null,
  } } });
  assert.equal(catalog.models.length, 1);
  assert.equal(catalog.models[0]!.context, undefined);
  assert.equal(catalog.models[0]!.outputLimit, undefined);
  assert.doesNotMatch(JSON.stringify(catalog.models), /evil.test|SECRET|exfiltrate/);
});

test("models.dev uses one daily cache, deduplicates fetches and preserves valid data offline", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-models-"));
  const env = { TALOS_CONFIG_DIR: root };
  let calls = 0;
  const fetcher = (async (url, init) => { calls++; assert.equal(url, "https://models.dev/api.json");
    assert.deepEqual(init?.headers, { accept: "application/json" }); return Response.json(payload); }) as typeof fetch;
  try {
    const [a, b] = await Promise.all([loadModelsDev(env, { fetch: fetcher }), loadModelsDev(env, { fetch: fetcher })]);
    assert.equal(a, b); assert.equal(calls, 1);
    await loadModelsDev(env, { fetch: fetcher }); assert.equal(calls, 1);
    assert.deepEqual(readdirSync(join(root, "cache")).sort(), ["models.dev.d", "models.dev.json"]);
    const before = readFileSync(join(root, "cache", "models.dev.json"), "utf8");
    const offline = await loadModelsDev(env, { force: true, fetch: (async () => { throw new Error("offline"); }) as typeof fetch });
    assert.equal(offline.models.length, a.models.length);
    assert.equal(readFileSync(join(root, "cache", "models.dev.json"), "utf8"), before);
    assert.equal((await loadModelsDev(env, { force: true, fetch: fakeFetch({ error: "bad response" }) })).models.length, a.models.length);
    assert.equal((await loadModelsDev({ ...env, TALOS_MODELS_DEV: "0" }, { fetch: fetcher })).models.length, 0);
    assert.equal(calls, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("models.dev keeps one file per provider and reads only the index and the provider in use", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-models-split-"));
  const env = { TALOS_CONFIG_DIR: root };
  const monolithic = join(root, "cache", "models.dev.json");
  try {
    mkdirSync(join(root, "cache"));
    writeFileSync(monolithic, JSON.stringify({ fetchedAt: 123, data: { ...payload, "..": { models: {} }, empty: { models: {} } } }));
    _resetModelsDevCache();
    assert.equal(cachedModelCatalog(env).models.length, 4);
    const splitRoot = splitCatalogRoot(monolithic);
    const index = JSON.parse(readFileSync(join(splitRoot, "index.json"), "utf8"));
    assert.deepEqual(Object.keys(index.providers).sort(), ["anthropic", "openai", "openrouter"]);
    assert.equal(index.fetchedAt, 123);
    assert.deepEqual(readdirSync(join(splitRoot, index.version)).sort(), ["p-anthropic.json", "p-openai.json", "p-openrouter.json"]);

    const mtime = statSync(monolithic).mtime;
    writeFileSync(monolithic, "non e' json");
    utimesSync(monolithic, mtime, mtime);
    _resetModelsDevCache();
    const fromSplit = cachedModelCatalog(env);
    assert.equal(fromSplit.get("claude-code/claude-fable-5-1")!.context, 999000);
    assert.equal(fromSplit.models.length, 4);

    writeFileSync(monolithic, JSON.stringify({ fetchedAt: 456, data: { openai: payload.openai } }));
    utimesSync(monolithic, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    _resetModelsDevCache();
    assert.deepEqual(cachedModelCatalog(env).models.map(m => m.id), ["gpt-fixture"]);
    const refreshed = JSON.parse(readFileSync(join(splitRoot, "index.json"), "utf8"));
    assert.equal(refreshed.fetchedAt, 456);
    assert.notEqual(refreshed.version, index.version);

    writeFileSync(monolithic, JSON.stringify({ fetchedAt: 789, data: payload }));
    utimesSync(monolithic, new Date(Date.now() + 10000), new Date(Date.now() + 10000));
    _resetModelsDevCache();
    cachedModelCatalog(env);
    const versions = readdirSync(splitRoot).filter(entry => entry !== "index.json");
    assert.equal(versions.length, 2, "current and previous versions only");
    assert.ok(!versions.includes(index.version));
  } finally { _resetModelsDevCache(); rmSync(root, { recursive: true, force: true }); }
});

test("catalog survives restart and limits and effort reach the actual adapters without remapping", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-models-restart-"));
  const previous = process.env.TALOS_CONFIG_DIR;
  process.env.TALOS_CONFIG_DIR = root;
  try {
    mkdirSync(join(root, "cache"));
    writeFileSync(join(root, "cache", "models.dev.json"), JSON.stringify({ fetchedAt: Date.now(), data: payload }));
    assert.equal(cachedModelCatalog().models.length, 4);
    assert.equal(contextWindowFor("anthropic/claude-fable-5-1"), 999000);
    assert.equal(contextWindowFor("anthropic/claude-fable-5-1", 42000), 42000);
    assert.equal(maxOutputFor("anthropic/claude-fable-5-1"), 99000);
    assert.equal(maxInputFor("chatgpt/gpt-fixture"), 900000);
    const request = { model: "chatgpt/gpt-fixture", maxTokens: 1000, system: "X".repeat(900001 * 4),
      messages: [], tools: [], signal: new AbortController().signal };
    const plan = new RequestBudget().plan(request, { model: request.model, system: request.system });
    assert.equal(plan.ledger.window, 999000);
    assert.equal(plan.ledger.compactAt, 900000);
    assert.equal(plan.fits, false, "free combined context does not bypass the provider input ceiling");
    assert.deepEqual(anthropicEffort("xhigh", "claude-fable-5-1"), { output_config: { effort: "xhigh" }, thinking: { type: "adaptive", display: "summarized" } });
    assert.equal(anthropicEffort("medium", "claude-fable-5-1"), null);
    assert.equal(anthropicEffort("high", "no-reasoning"), null);
    assert.equal(responsesReasoningEffort("gpt-fixture", "max", process.env), "max");
    assert.deepEqual(compatReasoningField("https://api.openai.com/v1", "max", process.env, "gpt-fixture"), { key: "reasoning_effort", value: "max" });
    assert.deepEqual(compatReasoningField("https://openrouter.ai/api/v1", "max", process.env, "anthropic/claude-fable-5-1"), { key: "reasoning", value: { effort: "max" } });
  } finally {
    if (previous === undefined) delete process.env.TALOS_CONFIG_DIR; else process.env.TALOS_CONFIG_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
