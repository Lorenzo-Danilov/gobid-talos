import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOpenRouterModels, openRouterDetail } from "../src/providers/openrouter.js";
import { filterOptions, pickerPageSize } from "../src/tui/repl.js";

const SAMPLE = {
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
      id: "deepseek/deepseek-r1:free",
      name: "DeepSeek: R1 (free)",
      context_length: 64000,
      pricing: { prompt: "0", completion: "0" },
    },
    { id: "", name: "vuoto, da scartare" },
  ],
};

test("parseOpenRouterModels: estrae id/contesto/prezzi e scarta id vuoti", () => {
  const models = parseOpenRouterModels(SAMPLE);
  assert.equal(models.length, 3);
  const sonnet = models.find((m) => m.id === "anthropic/claude-sonnet-4-6");
  assert.ok(sonnet);
  assert.equal(sonnet?.contextLength, 200000);
  assert.equal(sonnet?.promptPrice, 3);
  assert.equal(sonnet?.completionPrice, 15);
});

test("parseOpenRouterModels: ordina per id e regge payload malformati", () => {
  const models = parseOpenRouterModels(SAMPLE);
  assert.deepEqual(models.map((m) => m.id), [
    "anthropic/claude-sonnet-4-6",
    "deepseek/deepseek-r1:free",
    "google/gemini-2.5-flash",
  ]);
  assert.deepEqual(parseOpenRouterModels(null), []);
  assert.deepEqual(parseOpenRouterModels({}), []);
  assert.deepEqual(parseOpenRouterModels({ data: "x" }), []);
});

test("parseOpenRouterModels: marca isFree per id `:free` o prezzo azzerato", () => {
  const models = parseOpenRouterModels(SAMPLE);
  const sonnet = models.find((m) => m.id === "anthropic/claude-sonnet-4-6");
  const gemini = models.find((m) => m.id === "google/gemini-2.5-flash");
  const r1 = models.find((m) => m.id === "deepseek/deepseek-r1:free");
  assert.equal(sonnet?.isFree, false);
  assert.equal(gemini?.isFree, true);
  assert.equal(r1?.isFree, true);
});

test("openRouterDetail: riepilogo compatto con contesto e prezzo", () => {
  const d = openRouterDetail({ id: "x", contextLength: 200000, promptPrice: 3, completionPrice: 15 });
  assert.match(d, /200k ctx/);
  assert.match(d, /\$3\/15 per 1M/);
  const free = openRouterDetail({ id: "y", contextLength: 1048576, isFree: true });
  assert.match(free, /1049k ctx/);
  assert.doesNotMatch(free, /per 1M/);
  assert.match(free, /free/);
});

test("filterOptions: filtra per substring case-insensitive su label+detail", () => {
  const opts = [
    { label: "openrouter/anthropic/claude-sonnet-4-6", detail: "200k ctx" },
    { label: "openrouter/google/gemini-2.5-flash", detail: "1049k ctx" },
    { label: "openrouter/openai/gpt-4o", detail: "128k ctx" },
  ];
  assert.equal(filterOptions(opts, "").length, 3);
  assert.deepEqual(filterOptions(opts, "claude").map((o) => o.label), [
    "openrouter/anthropic/claude-sonnet-4-6",
  ]);
  assert.equal(filterOptions(opts, "GEMINI").length, 1);
  assert.deepEqual(filterOptions(opts, "gpt 128").map((o) => o.label), [
    "openrouter/openai/gpt-4o",
  ]);
  assert.equal(filterOptions(opts, "mistral").length, 0);
});

test("filterOptions: cercando 'free' trova i modelli gratuiti (tag nel detail)", () => {
  const opts = [
    { label: "openrouter/anthropic/claude-sonnet-4-6", detail: openRouterDetail({ id: "anthropic/claude-sonnet-4-6", contextLength: 200000, promptPrice: 3, completionPrice: 15 }) },
    { label: "openrouter/deepseek/deepseek-r1:free", detail: openRouterDetail({ id: "deepseek/deepseek-r1:free", contextLength: 64000, isFree: true }) },
    { label: "openrouter/google/gemini-2.5-flash", detail: openRouterDetail({ id: "google/gemini-2.5-flash", contextLength: 1048576, isFree: true }) },
  ];
  assert.deepEqual(filterOptions(opts, "free").map((o) => o.label), [
    "openrouter/deepseek/deepseek-r1:free",
    "openrouter/google/gemini-2.5-flash",
  ]);
});

test("picker: il centro comandi usa l'altezza del terminale, i picker normali restano compatti", () => {
  assert.equal(pickerPageSize(40), 7);
  assert.equal(pickerPageSize(40, true), 26);
  assert.equal(pickerPageSize(24, true), 18);
});
