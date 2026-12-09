import { test } from "node:test";
import assert from "node:assert/strict";
import { AnthropicProvider } from "../src/providers/anthropic.js";
import { defaultRegistry } from "../src/providers/registry.js";

const SSE = [
  'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
  'event: message_stop\ndata: {"type":"message_stop"}\n\n',
].join("");

function captureUrls(t: import("node:test").TestContext): string[] {
  const urls: string[] = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    return new Response(SSE, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  return urls;
}

const request = () => ({
  model: "claude-haiku-4-5", system: "", messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "ciao" }] }],
  tools: [], maxTokens: 100, signal: new AbortController().signal,
});

test("Anthropic usa l'endpoint ufficiale se non indicato", async (t) => {
  const urls = captureUrls(t);
  await new AnthropicProvider("k").complete(request());
  assert.equal(urls[0], "https://api.anthropic.com/v1/messages");
});

test("Anthropic accetta una base URL con o senza /v1 e slash finale", async (t) => {
  const urls = captureUrls(t);
  await new AnthropicProvider("k", "http://127.0.0.1:4000/").complete(request());
  await new AnthropicProvider("k", "http://127.0.0.1:4000/v1").complete(request());
  assert.deepEqual(urls, ["http://127.0.0.1:4000/v1/messages", "http://127.0.0.1:4000/v1/messages"]);
});

test("TALOS_ANTHROPIC_BASE_URL instrada il provider del registro", async (t) => {
  const urls = captureUrls(t);
  const registry = defaultRegistry({ ANTHROPIC_API_KEY: "k", TALOS_ANTHROPIC_BASE_URL: "http://127.0.0.1:4100", TALOS_NO_GLOBAL_CONFIG: "1" });
  const resolved = registry.resolve("anthropic/claude-haiku-4-5");
  assert.ok(resolved);
  await resolved.provider.complete({ ...request(), model: resolved.modelId });
  assert.equal(urls[0], "http://127.0.0.1:4100/v1/messages");
});
