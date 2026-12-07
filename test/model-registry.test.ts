import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOpenRouterModels } from "../src/providers/openrouter.js";
import {
  ModelRegistry,
  modelRegistryFrom,
  toModelInfo,
} from "../src/providers/model-registry.js";

const SAMPLE = parseOpenRouterModels({
  data: [
    {
      id: "anthropic/claude-sonnet-4-6",
      name: "Anthropic: Claude Sonnet 4.6",
      context_length: 200000,
      pricing: { prompt: "0.000003", completion: "0.000015" },
    },
    {
      id: "google/gemini-2.5-flash",
      name: "Google: Gemini 2.5 Flash",
      context_length: 1048576,
      pricing: { prompt: "0", completion: "0" },
    },
    {
      id: "openai/gpt-4o",
      name: "OpenAI: GPT-4o",
      context_length: 128000,
      pricing: { prompt: "0.0000025", completion: "0.00001" },
    },
  ],
});

test("toModelInfo: mappa prezzi prompt/completion su input/output", () => {
  const info = toModelInfo(SAMPLE.find((m) => m.id === "anthropic/claude-sonnet-4-6")!);
  assert.equal(info.inputPricePerM, 3);
  assert.equal(info.outputPricePerM, 15);
  assert.equal(info.contextLength, 200000);
});

test("ModelRegistry: get/has/list/size con lookup per id", () => {
  const reg = modelRegistryFrom(SAMPLE);
  assert.equal(reg.size, 3);
  assert.equal(reg.isEmpty(), false);
  assert.ok(reg.has("openai/gpt-4o"));
  assert.equal(reg.has("inesistente/x"), false);
  const gpt = reg.get("openai/gpt-4o");
  assert.equal(gpt?.inputPricePerM, 2.5);
  assert.equal(gpt?.outputPricePerM, 10);
  assert.deepEqual(reg.ids(), [
    "anthropic/claude-sonnet-4-6",
    "google/gemini-2.5-flash",
    "openai/gpt-4o",
  ]);
});

test("ModelRegistry: lookup robusto col prefisso openrouter/", () => {
  const reg = modelRegistryFrom(SAMPLE);
  assert.ok(reg.has("openrouter/openai/gpt-4o"));
  assert.equal(reg.get("openrouter/openai/gpt-4o")?.id, "openai/gpt-4o");
  assert.equal(reg.get(""), undefined);
});

test("ModelRegistry: search per substring case-insensitive e termini multipli", () => {
  const reg = modelRegistryFrom(SAMPLE);
  assert.equal(reg.search("").length, 3);
  assert.deepEqual(reg.search("claude").map((m) => m.id), ["anthropic/claude-sonnet-4-6"]);
  assert.equal(reg.search("GEMINI").length, 1);
  assert.deepEqual(reg.search("openai gpt").map((m) => m.id), ["openai/gpt-4o"]);
  assert.equal(reg.search("mistral").length, 0);
});

test("ModelRegistry: pricing ritorna input/output per 1M", () => {
  const reg = modelRegistryFrom(SAMPLE);
  assert.deepEqual(reg.pricing("anthropic/claude-sonnet-4-6"), { input: 3, output: 15 });
  assert.deepEqual(reg.pricing("google/gemini-2.5-flash"), { input: undefined, output: undefined });
  assert.equal(reg.pricing("inesistente"), undefined);
});

test("ModelRegistry: estimateCost calcola input/output/total in USD", () => {
  const reg = modelRegistryFrom(SAMPLE);
  const est = reg.estimateCost("anthropic/claude-sonnet-4-6", 1_000_000, 500_000);
  assert.equal(est.known, true);
  assert.equal(est.inputCost, 3);
  assert.equal(est.outputCost, 7.5);
  assert.equal(est.totalCost, 10.5);
});

test("ModelRegistry: estimateCost morbido per modelli sconosciuti o gratuiti", () => {
  const reg = modelRegistryFrom(SAMPLE);
  const unknown = reg.estimateCost("inesistente/x", 1000, 1000);
  assert.deepEqual(unknown, { inputCost: 0, outputCost: 0, totalCost: 0, known: false });
  const free = reg.estimateCost("google/gemini-2.5-flash", 1000, 1000);
  assert.equal(free.totalCost, 0);
  assert.equal(free.known, false);
});

test("ModelRegistry vuoto: API utilizzabile senza dati", () => {
  const reg = new ModelRegistry();
  assert.equal(reg.isEmpty(), true);
  assert.equal(reg.size, 0);
  assert.deepEqual(reg.list(), []);
  assert.equal(reg.get("x"), undefined);
  assert.equal(reg.estimateCost("x", 10, 10).known, false);
});
