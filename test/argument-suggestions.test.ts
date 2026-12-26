import { test } from "node:test";
import assert from "node:assert/strict";
import { ArgumentSuggestions, matchArguments, type ArgumentSources } from "../src/tui/argument-suggestions.js";
import { argumentSources } from "../src/tui/argument-sources.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { Harness } from "../src/core/bootstrap.js";

const values = (...names: string[]) => () => names.map(value => ({ value, description: "" }));
const sources: ArgumentSources = {
  efforts: values("default", "low", "medium", "high", "xhigh"),
  models: values("anthropic/claude-opus-5", "openai/gpt-6"),
  mcp: values("company docs", "reconnect all"),
};

test("arguments of model, effort and mcp are offered and filtered while typing", () => {
  const list = new ArgumentSuggestions(sources);
  const names = (text: string) => list.suggestions(text, text.length).map(row => row.value);
  assert.deepEqual(names("/effort "), ["default", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(names("/effort h"), ["high", "xhigh"]);
  assert.deepEqual(names("/model gpt"), ["openai/gpt-6"]);
  assert.deepEqual(names("/mcp reconnect"), ["reconnect all"]);
  assert.deepEqual(names("/verbosity m"), ["medium"]);
  assert.deepEqual(names("/effort high"), [], "a complete value closes the list");
  assert.deepEqual(names("/rename high"), []);
  assert.deepEqual(names("/constructor x"), []);
  assert.deepEqual(names("effort h"), []);
  assert.deepEqual(list.suggestions("/effort h", 3), []);
  assert.equal(matchArguments(Array.from({ length: 90 }, (_, i) => ({ value: `m${i}`, description: "" })), "m").length, 50);
});

test("the same text does not read the sources again until the memory expires", () => {
  let reads = 0, now = 0;
  const list = new ArgumentSuggestions({ ...sources, models: () => { reads++; return sources.models(); } }, () => now);
  list.suggestions("/model g", 8); list.suggestions("/model g", 8);
  assert.equal(reads, 1);
  now = 3000; list.suggestions("/model g", 8);
  assert.equal(reads, 2);
});

test("Tab completes the value and Enter still sends what was written", async () => {
  const submitted: string[] = [], list = new ArgumentSuggestions(sources);
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    fileSuggestions: (buffer, cursor) => list.suggestions(buffer, cursor), onSubmit: async line => { submitted.push(line); }, onQuit() {} });
  const p = ui as unknown as { active: boolean; buffer: string; render(): void; feed(s: string): void };
  p.active = true; p.render = () => {};
  p.feed("/effort me"); p.feed("\t");
  assert.equal(p.buffer.trim(), "/effort medium");
  p.feed("\r");
  await new Promise(resolve => setImmediate(resolve));
  p.feed("/effort h"); p.feed("\r");
  await new Promise(resolve => setImmediate(resolve));
  ui.setStatus(null); p.active = false;
  assert.deepEqual(submitted.map(line => line.trim()), ["/effort medium", "/effort h"]);
});

test("the sources follow the current model and the configured MCP servers", () => {
  const harness = { env: { TALOS_MODELS_DEV: "0" }, config: { model: "anthropic/claude-opus-5" }, providers: { resolve: () => undefined },
    mcp: { configurations: () => ({ docs: {}, mail: {} }) }, plugins: { mcp: { configurations: () => ({ docs: {} }) } } } as unknown as Harness;
  const live = argumentSources(harness, () => []);
  assert.deepEqual(live.efforts().map(row => row.value), ["default", "low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(live.mcp().map(row => row.value), ["docs", "mail", "reconnect all"]);
});
