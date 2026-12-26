import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCustomProviders, saveCustomProvider } from "../src/core/custom-providers.js";
import { gatewayHeaders, gatewayPreset, normalizeGatewayAuth } from "../src/providers/gateway-presets.js";
import { discoverProviderModels } from "../src/providers/custom-models.js";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";
import { defaultRegistry } from "../src/providers/registry.js";
import { providerRows } from "../src/tui/provider-menu.js";
import { promptGatewayHeaders } from "../src/tui/gateway-headers.js";

const key = ["fake", "gateway", "key"].join("-"), config = ["pc", "fake", "config"].join("-");
const stored = { id: "custom-portkey", label: "Portkey", baseUrl: "https://gateway.example/v1", apiKey: key, models: ["@openai-prod/model"], keyHeader: "x-portkey-api-key", headers: { "x-portkey-config": config } };
const env = () => ({ TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-gateway-")) });

test("known gateway names select their preset and other names do not", () => {
  assert.equal(gatewayPreset("Lite LLM aziendale")?.id, "litellm");
  assert.equal(gatewayPreset("Kong")?.keyHeader, "apikey");
  assert.equal(gatewayPreset("my-portkey")?.keyHeader, "x-portkey-api-key");
  assert.equal(gatewayPreset("Bifrost")?.keyHeader, "x-bf-vk");
  assert.equal(gatewayPreset("Hong Kongress"), undefined);
  assert.equal(gatewayPreset("Hong Kong AI"), undefined);
  assert.equal(gatewayPreset("OpenRouter"), undefined);
});

test("gateway headers reject reserved names, line breaks and a duplicated key header", () => {
  assert.deepEqual(gatewayHeaders(key), { authorization: "Bearer " + key });
  assert.deepEqual(gatewayHeaders(key, { keyHeader: "apikey" }), { apikey: key });
  assert.deepEqual(gatewayHeaders("", { keyHeader: "apikey" }), {});
  for (const auth of [{ headers: { Host: "x" } }, { headers: { "x-a": "one\r\nx-b: two" } }, { headers: { "bad name": "x" } }, { headers: { "x-a": " " } },
    { keyHeader: "cookie" }, { keyHeader: "apikey", headers: { apikey: "x" } }, { headers: { Authorization: "x" } }])
    assert.throws(() => normalizeGatewayAuth(auth));
});

test("a saved gateway sends its headers for chat and model list, and hides them in the menu", async t => {
  const home = env(); saveCustomProvider(home, stored, true);
  assert.deepEqual(loadCustomProviders(home)[0]?.headers, stored.headers);
  const registry = defaultRegistry(home, { detectOAuth: false });
  assert.doesNotMatch(JSON.stringify(providerRows(home, registry, "custom-portkey/@openai-prod/model")), new RegExp(key + "|" + config));
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const calls: { url: string; headers: Headers; redirect?: string }[] = [];
  globalThis.fetch = (async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers), redirect: init?.redirect });
    return String(url).endsWith("/models") ? Response.json({ data: [{ id: "live-model" }] })
      : new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const signal = new AbortController().signal, resolved = registry.resolve("custom-portkey/@openai-prod/model")!;
  await resolved.provider.complete({ system: "test", messages: [], tools: [], model: resolved.modelId, maxTokens: 10, signal });
  assert.equal((await resolved.provider.listModels?.(signal))?.[0]?.id, "live-model");
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.headers.get("x-portkey-api-key"), key);
    assert.equal(call.headers.get("x-portkey-config"), config);
    assert.equal(call.headers.get("authorization"), null);
    assert.equal(call.redirect, "error");
  }
});

test("the Responses endpoint keeps gateway headers away from redirects", async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const calls: { url: string; redirect?: string }[] = [];
  globalThis.fetch = (async (url, init) => {
    calls.push({ url: String(url), redirect: init?.redirect });
    return new Response(String(url).endsWith("/responses") ? "stop" : "use /v1/responses", { status: 400 });
  }) as typeof fetch;
  const provider = new OpenAICompatProvider("custom-x", "X", "https://api.openai.com/v1", key, ["m"], { headers: { "x-extra": config } });
  await provider.complete({ system: "test", messages: [], tools: [], model: "responses-only-fixture", maxTokens: 10, signal: new AbortController().signal }).catch(() => undefined);
  assert.deepEqual(calls.map(call => [call.url.split("/").at(-1), call.redirect]), [["completions", "error"], ["responses", "error"]]);
});

test("model discovery uses the gateway headers", async () => {
  let seen = new Headers();
  const models = await discoverProviderModels("https://gateway.example/v1", key, (async (_url, init) => { seen = new Headers(init?.headers); return Response.json({ data: [{ id: "one" }] }); }) as typeof fetch, { keyHeader: "x-bf-vk" });
  assert.deepEqual(models, ["one"]);
  assert.equal(seen.get("x-bf-vk"), key);
  assert.equal(seen.get("authorization"), null);
});

test("the preset asks only for its own headers and hides the secret one", async () => {
  const asked: (boolean | undefined)[] = [], answers = ["", config];
  const ctl = { promptInput: async (_label: string, options?: { secret?: boolean }) => { asked.push(options?.secret); return answers.shift() ?? null; } };
  assert.deepEqual(await promptGatewayHeaders(ctl as never, gatewayPreset("Portkey"), "title"), { "x-portkey-config": config });
  assert.deepEqual(asked, [false, true]);
  assert.deepEqual(await promptGatewayHeaders(ctl as never, undefined, "title"), {});
  assert.equal(await promptGatewayHeaders(ctl as never, gatewayPreset("Portkey"), "title"), null);
});
