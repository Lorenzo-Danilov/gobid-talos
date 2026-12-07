import { test } from "node:test";
import assert from "node:assert/strict";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { AnthropicProvider, FINE_TOOL_STREAMING_BETA, anthropicBetaHeader, wantsFineToolStreaming } from "../src/providers/anthropic.js";

const SSE = [
  'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"write_file","input":{}}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"a.ts\\",\\"content\\":\\"' + "x".repeat(3000) + '"}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"' + "y".repeat(3000) + '\\"}"}}\n\n',
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":10}}\n\n',
  'event: message_stop\ndata: {"type":"message_stop"}\n\n',
].join("");

function mockFetch(t: import("node:test").TestContext, betas: string[]): void {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    betas.push(String((init.headers as Record<string, string>)["anthropic-beta"] ?? ""));
    return new Response(SSE, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
}

const request = (onToolDelta?: (e: { delta: string }) => void, onActivity?: (l: string) => void) => ({
  model: "claude-haiku-4-5", system: "", messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "ciao" }] }],
  tools: [], maxTokens: 100, signal: new AbortController().signal, onToolDelta, onActivity,
});

test("claude-code: chiede lo streaming a grana fine degli argomenti dei tool", async (t) => {
  const betas: string[] = [];
  mockFetch(t, betas);
  const deltas: string[] = [], activity: string[] = [];
  const provider = new AnthropicOAuthProvider({ accessToken: "t", refreshToken: "", expiresAt: 0 }, {});
  const turn = await provider.complete(request(e => deltas.push(e.delta), l => activity.push(l)));
  assert.ok(betas[0]!.split(",").includes(FINE_TOOL_STREAMING_BETA));
  assert.ok(betas[0]!.split(",").includes("oauth-2025-04-20"));
  assert.equal(turn.stopReason, "tool_use");
  assert.equal(String(turn.toolCalls[0]!.input["content"]).length, 6000);
  assert.ok(deltas.filter(Boolean).length >= 2);
  assert.ok(activity.some(l => /scrivo write_file · \d+ KB/.test(l)));
});

test("claude-code: TALOS_FINE_TOOL_STREAMING=off non manda la beta", async (t) => {
  const betas: string[] = [];
  mockFetch(t, betas);
  const provider = new AnthropicOAuthProvider({ accessToken: "t", refreshToken: "", expiresAt: 0 }, { TALOS_FINE_TOOL_STREAMING: "off" });
  await provider.complete(request());
  assert.ok(!betas[0]!.includes(FINE_TOOL_STREAMING_BETA));
});

test("API key: la beta si somma alla 1M senza voci vuote", async (t) => {
  const betas: string[] = [];
  mockFetch(t, betas);
  await new AnthropicProvider("k").complete({ ...request(), model: "claude-sonnet-4-6" });
  assert.ok(betas[0]!.split(",").includes(FINE_TOOL_STREAMING_BETA));
  assert.ok(betas[0]!.includes("context-1m"));
  assert.equal(anthropicBetaHeader("a", false, undefined, "b"), "a,b");
  assert.equal(wantsFineToolStreaming({ TALOS_FINE_TOOL_STREAMING: "0" }), false);
  assert.equal(wantsFineToolStreaming({}), true);
});
