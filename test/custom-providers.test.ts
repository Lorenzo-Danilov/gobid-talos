import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCustomProviders, normalizeProviderEndpoint, saveCustomProvider } from "../src/core/custom-providers.js";
import { defaultRegistry } from "../src/providers/registry.js";
import { providerRows, removeProvider, saveProviderBaseUrl, saveProviderKey } from "../src/tui/provider-menu.js";

const fixture = () => ({ TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-custom-provider-")) });
const provider = { id: "custom-gateway", label: "My gateway", baseUrl: "https://gateway.example/v1", apiKey: "test-private-key", models: ["vendor/my-model"] };

test("custom providers persist independently, reload with models and can be edited and removed", () => {
  const env = fixture();
  const file = join(env.TALOS_CONFIG_DIR, "config.json");
  writeFileSync(file, JSON.stringify({ effort: "high", providers: { openai: { apiKey: "other" } } }));
  saveCustomProvider(env, provider, true);
  saveCustomProvider(env, { ...provider, id: "custom-second", label: "Second" }, true);
  assert.equal(loadCustomProviders(env).length, 2);
  assert.throws(() => saveCustomProvider(env, provider, true), /Esiste/);
  assert.equal(defaultRegistry(env, { detectOAuth: false }).resolve("custom-gateway/vendor/my-model")?.modelId, "vendor/my-model");
  const rows = providerRows(env, defaultRegistry(env, { detectOAuth: false }), "custom-gateway/vendor/my-model");
  assert.equal(rows[0]?.label, "My gateway");
  assert.doesNotMatch(JSON.stringify(rows), /test-private-key/);
  assert.equal(saveProviderKey(env, provider.id, "new-key").ok, true);
  assert.equal(saveProviderBaseUrl(env, provider.id, "https://second.example/v1/").ok, true);
  const updated = loadCustomProviders(env).find(item => item.id === provider.id)!;
  assert.equal(updated.apiKey, "new-key");
  assert.equal(updated.baseUrl, "https://second.example/v1");
  assert.equal(removeProvider(env, provider.id).ok, true);
  assert.equal(defaultRegistry(env, { detectOAuth: false }).get(provider.id), undefined);
  assert.equal(loadCustomProviders(env).length, 1);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.effort, "high");
  assert.equal(saved.providers.openai.apiKey, "other");
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("endpoint normalization preserves proxy paths and refuses embedded credentials and invalid config", () => {
  assert.equal(normalizeProviderEndpoint("https://api.example/"), "https://api.example/v1");
  assert.equal(normalizeProviderEndpoint("http://localhost:8000/proxy/v1/chat/completions"), "http://localhost:8000/proxy/v1");
  for (const endpoint of ["file:///tmp/key", "https://user:secret@example/v1", "https://api.example/v1?api_key=secret"])
    assert.throws(() => normalizeProviderEndpoint(endpoint));
  const env = fixture();
  assert.throws(() => saveCustomProvider(env, { ...provider, id: "openai" }));
  assert.throws(() => saveCustomProvider(env, { ...provider, models: [] }));
  assert.throws(() => saveCustomProvider({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }, provider));
  writeFileSync(join(env.TALOS_CONFIG_DIR, "config.json"), "broken config");
  assert.throws(() => saveCustomProvider(env, provider));
  assert.equal(readFileSync(join(env.TALOS_CONFIG_DIR, "config.json"), "utf8"), "broken config");
});

test("a reloaded custom provider sends the requested model and key to its configured endpoint", async t => {
  const env = fixture(); saveCustomProvider(env, provider);
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  let called = false;
  globalThis.fetch = (async (url, init) => {
    called = true;
    assert.equal(String(url), "https://gateway.example/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-private-key");
    assert.equal(JSON.parse(String(init?.body)).model, "vendor/my-model");
    return new Response('data: {"choices":[{"delta":{"content":"Connected"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const resolved = defaultRegistry(env, { detectOAuth: false }).resolve("custom-gateway/vendor/my-model")!;
  const result = await resolved.provider.complete({ system: "test", messages: [], tools: [], model: resolved.modelId, maxTokens: 100, signal: new AbortController().signal });
  assert.equal(called, true);
  assert.equal(result.text, "Connected");
});
