import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRegistry } from "../src/providers/registry.js";
import { filledBaseUrl, HOSTED_PROVIDERS } from "../src/providers/hosted-providers.js";
import { providerRows } from "../src/tui/provider-menu.js";
import type { CompletionRequest } from "../src/core/types.js";

const BASE = { TALOS_NO_GLOBAL_CONFIG: "1" };
const registry = (env: NodeJS.ProcessEnv) => defaultRegistry({ ...BASE, ...env }, { detectOAuth: false });
const request = (model: string) => ({ model, system: "s", messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }], tools: [], maxTokens: 100,
  signal: new AbortController().signal }) as unknown as CompletionRequest;

async function sentTo(env: NodeJS.ProcessEnv, model: string): Promise<{ url: string; key: string | null; body: Record<string, unknown> }> {
  const original = globalThis.fetch, seen: { url: string; key: string | null; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url: String(url), key: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
    return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  try {
    const found = registry(env).resolve(model)!;
    await found.provider.complete(request(found.modelId));
  } finally { globalThis.fetch = original; }
  return seen[0]!;
}

test("each hosted service needs only its key and receives the model name as it is", async () => {
  for (const spec of HOSTED_PROVIDERS) {
    const env = { [spec.envKey]: "chiave-finta", CLOUDFLARE_ACCOUNT_ID: "conto1" };
    assert.equal(registry({}).get(spec.id), undefined, spec.id);
    const sent = await sentTo(env, `${spec.id}/${spec.models[0]}`);
    assert.equal(sent.url, spec.baseUrl!.replace("{CLOUDFLARE_ACCOUNT_ID}", "conto1") + "/chat/completions");
    assert.equal(sent.key, "Bearer chiave-finta");
    assert.equal(sent.body["model"], spec.models[0]);
  }
});

test("Cloudflare stays off without a valid account", () => {
  for (const account of [undefined, "", "a/../b", "x y"]) {
    const env = { CLOUDFLARE_API_KEY: "k", ...(account === undefined ? {} : { CLOUDFLARE_ACCOUNT_ID: account }) };
    assert.equal(registry(env).get("cloudflare-workers-ai"), undefined);
    const row = providerRows({ ...BASE, ...env }, registry(env), "x/y").find(item => item.id === "cloudflare-workers-ai")!;
    assert.deepEqual([row.configured, row.source, row.baseUrl], [false, null, null]);
  }
  assert.equal(filledBaseUrl("https://a/{UNO}/v1", { UNO: "ab-1" }), "https://a/ab-1/v1");
});

test("a key kept for other uses does not become the first choice", () => {
  assert.match(registry({ HF_TOKEN: "k" }).firstAvailableModel()!, /^ollama\//);
  assert.match(registry({ HF_TOKEN: "k", GROQ_API_KEY: "k" }).firstAvailableModel()!, /^groq\//);
});
