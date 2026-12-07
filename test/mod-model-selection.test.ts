import { test } from "node:test";
import assert from "node:assert/strict";
import { ProviderRegistry } from "../src/providers/registry.js";
import { auxiliaryModel, classifierModel } from "../src/core/mod-model-selection.js";

function provider(registry: ProviderRegistry, id: string, models: readonly string[]) {
  registry.register({ id, models, complete: async () => { throw Error('No model call expected'); } });
}

test("auxiliary aliases use advertised models from the selected provider and aggregator vendor", () => {
  const registry = new ProviderRegistry();
  provider(registry, 'first', ['claude-haiku-99']);
  provider(registry, 'selected', ['claude-opus-5', 'claude-haiku-4', 'claude-haiku-5-preview', 'claude-haiku-4-5', 'claude-sonnet-5']);
  assert.equal(auxiliaryModel(registry, 'selected/claude-opus-5', 'haiku'), 'selected/claude-haiku-4-5');
  assert.equal(auxiliaryModel(registry, 'selected/claude-opus-5', 'sonnet'), 'selected/claude-sonnet-5');
  assert.equal(auxiliaryModel(registry, 'unknown/current', 'first/claude-haiku-99'), 'first/claude-haiku-99');
  assert.throws(() => auxiliaryModel(registry, 'first/claude-haiku-99', 'opus'), /non disponibile/);
  provider(registry, 'router', ['anthropic/claude-opus-5', 'anthropic/claude-haiku-4', 'other/claude-haiku-99']);
  assert.equal(auxiliaryModel(registry, 'router/anthropic/claude-opus-5', 'haiku'), 'router/anthropic/claude-haiku-4');
  for (const invalid of ['', 'bad model', 'first/model\0', null]) assert.throws(() => auxiliaryModel(registry, 'first/current', invalid), /non valido/);
});

test("spoken Claude names map to the advertised id of the current provider", () => {
  const registry = new ProviderRegistry();
  provider(registry, 'other', ['claude-fable-9-9']);
  provider(registry, 'claude-code', ['claude-opus-5-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-haiku-4-5-20251001']);
  const current = 'claude-code/claude-opus-5-5';
  for (const spoken of ['fable-5.2', 'claude-fable-5.2', 'Fable-5-2', 'FABLE-5.2']) assert.equal(auxiliaryModel(registry, current, spoken), 'claude-code/claude-fable-5-2');
  assert.equal(auxiliaryModel(registry, current, 'claude-fable-5-2'), 'claude-fable-5-2');
  assert.equal(registry.resolve('claude-fable-5-2')?.provider.id, 'claude-code');
  assert.equal(auxiliaryModel(registry, current, 'fable'), 'claude-code/claude-fable-5-2');
  assert.equal(auxiliaryModel(registry, current, 'haiku-4.5'), 'claude-code/claude-haiku-4-5-20251001');
  assert.equal(auxiliaryModel(registry, current, 'other/claude-fable-9-9'), 'other/claude-fable-9-9');
  assert.equal(auxiliaryModel(registry, current, 'fable-7.0'), 'fable-7.0');
  assert.equal(registry.resolve(auxiliaryModel(registry, current, 'fable-7.0')), null);
});

test("classifier default stays local, prefers its model family, and honors explicit host configuration", () => {
  const registry = new ProviderRegistry();
  provider(registry, 'other', ['claude-haiku-99']);
  provider(registry, 'local', ['large']);
  assert.equal(classifierModel(registry, 'local/large', undefined), 'local/large');
  provider(registry, 'open', ['gpt-5', 'gpt-5-mini', 'o4-mini']);
  assert.equal(classifierModel(registry, 'open/gpt-5', undefined), 'open/gpt-5-mini');
  assert.equal(classifierModel(registry, 'open/gpt-5', 'open/gpt-5'), 'open/gpt-5');
  assert.equal(classifierModel(registry, 'local/large', undefined, 'other/claude-haiku-99'), 'other/claude-haiku-99');
  assert.equal(classifierModel(registry, 'local/large', 'local/large', 'other/claude-haiku-99'), 'local/large');
  assert.throws(() => classifierModel(registry, 'local/large', undefined, 'haiku'), /provider\/model/);
  assert.throws(() => classifierModel(registry, 'local/large', undefined, 'missing/model'), /non disponibile/);
  provider(registry, 'router', ['vendor/large', 'elsewhere/gpt-mini']);
  assert.equal(classifierModel(registry, 'router/vendor/large', undefined), 'router/vendor/large');
  provider(registry, 'private', ['haiku-corp/large', 'haiku-corp/larger']);
  assert.equal(classifierModel(registry, 'private/haiku-corp/large', undefined), 'private/haiku-corp/large');
  assert.throws(() => auxiliaryModel(registry, 'private/haiku-corp/large', 'haiku'), /non disponibile/);
});
