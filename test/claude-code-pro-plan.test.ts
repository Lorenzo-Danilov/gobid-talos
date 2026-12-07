import { test } from "node:test";
import assert from "node:assert/strict";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { ProviderRegistry } from "../src/providers/registry.js";

const SSE = [
  'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
  'event: message_stop\ndata: {"type":"message_stop"}\n\n',
].join("");

test("piano Pro: il 429 sulla finestra 1M fa riprovare senza beta e non la richiede piu'", async (t) => {
  const betas: string[] = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const beta = String((init.headers as Record<string, string>)["anthropic-beta"]);
    betas.push(beta);
    if (beta.includes("context-1m")) {
      return new Response('{"type":"error","error":{"type":"rate_limit_error","message":"Usage credits are required for long context requests."}}', { status: 429 });
    }
    return new Response(SSE, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const provider = new AnthropicOAuthProvider({ accessToken: "t", refreshToken: "", expiresAt: 0 }, {});
  const request = { model: "claude-sonnet-4-6", system: "", messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "ciao" }] }],
    tools: [], maxTokens: 100, signal: new AbortController().signal };
  const first = await provider.complete(request);
  assert.notEqual(first.stopReason, "error");
  assert.equal(betas.length, 2);
  await provider.complete(request);
  assert.equal(betas.length, 3);
  assert.ok(!betas[2]!.includes("context-1m"));
});

test("anthropic/<modello> servito da claude-code passa senza prefisso", () => {
  const registry = new ProviderRegistry();
  registry.register(new AnthropicOAuthProvider({ accessToken: "t", refreshToken: "", expiresAt: 0 }, {}));
  assert.deepEqual(registry.resolve("anthropic/claude-sonnet-4-6")?.modelId, "claude-sonnet-4-6");
});
