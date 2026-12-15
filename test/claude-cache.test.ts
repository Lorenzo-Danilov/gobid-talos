import { test } from "node:test";
import assert from "node:assert/strict";
import { claudePrompt, claudeCacheTtl, parseAnthropicStream } from "../src/providers/anthropic.js";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { effortRoutingEnabled } from "../src/core/effort.js";
import type { CompletionRequest } from "../src/core/types.js";

const request = (extra: Partial<CompletionRequest> = {}): CompletionRequest => ({
  model: "claude-opus-5", system: "Stable instructions", turnContext: "Current state A",
  messages: [{ role: "user", content: [{ type: "text", text: "Inspect the project" }] }],
  tools: [], signal: new AbortController().signal, ...extra,
});
const stripMarkers = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, v) => key === "cache_control" ? undefined : v));

test("Claude: changing context preserves the cached history across tool batches", () => {
  const first = request();
  const a = claudePrompt(first, "1h");
  const b = claudePrompt(request({ turnContext: "State B", messages: [
    ...first.messages,
    { role: "assistant", content: [{ type: "tool_call", name: "read_file", id: "t1", input: { path: "a" } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "t1", output: "contents", isError: false }] },
  ] }), "1h");
  assert.deepEqual(a.system, b.system);
  assert.deepEqual(stripMarkers(a.messages.slice(0, -1)), stripMarkers(b.messages.slice(0, 1)));
  const messages = b.messages as { role: string; content: Record<string, unknown>[] }[];
  assert.equal(messages.at(-1)?.role, "system");
  assert.match(String(messages.at(-1)?.content[0]?.text), /State B/);
  assert.deepEqual(messages.at(-2)?.content[0]?.cache_control, { type: "ephemeral", ttl: "1h" });
  assert.equal(messages[2]?.content[0]?.type, "tool_result", "system never separates a tool call from its result");
  assert.equal("cache_control" in (messages.at(-1)?.content[0] ?? {}), false, "the volatile tail is never written to the cache");
  const history = (prompt: { messages: unknown[] }) => JSON.stringify(prompt.messages.slice(0, -1));
  const c = claudePrompt(request({ turnContext: "State C", messages: first.messages }), "1h");
  assert.equal(history(a), history(c), "a different turn context leaves the cached prefix byte-identical");
  assert.equal(JSON.stringify(first).includes("cache_control"), false);
});

test("Claude: legacy models retain authoritative context in top-level system", () => {
  for (const model of ["claude-sonnet-5", "claude-sonnet-4-6", "claude-opus-4-6", "unknown"]) {
    const p = claudePrompt(request({ model }));
    assert.match(JSON.stringify(p.system), /Current state A/);
    assert.equal(p.messages.length, 1);
  }
  for (const model of ["claude-opus-5", "claude-opus-4-8", "claude-fable-5-1", "claude-mythos-5"]) {
    assert.equal(claudePrompt(request({ model })).messages.length, 2);
  }
});

test("Claude: cache lasts five minutes like OpenCode and Claude Code; only the explicit override keeps an hour", () => {
  assert.equal(claudeCacheTtl({}), "5m");
  assert.equal(claudeCacheTtl({ TALOS_CLAUDE_CACHE_TTL: "1h" }), "1h");
  assert.equal(claudeCacheTtl({ TALOS_CLAUDE_CACHE_TTL: "invalid" }), "5m");
  assert.equal(effortRoutingEnabled({}, "claude-code"), false);
  assert.equal(effortRoutingEnabled({}, "anthropic"), false);
  assert.equal(effortRoutingEnabled({}, "openai"), true);
});

test("Claude SSE: final cumulative usage preserves initial input/cache without adding output twice", async () => {
  const events = [
    { type: "message_start", message: { usage: { input_tokens: 2, output_tokens: 1, cache_read_input_tokens: 399575, cache_creation_input_tokens: 393112 } } },
    { type: "message_delta", usage: { output_tokens: 5 } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } },
  ];
  const result = await parseAnthropicStream(new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join("")).body!);
  assert.deepEqual(result.usage, { inputTokens: 2, outputTokens: 9, cacheReadTokens: 399575, cacheWriteTokens: 393112 });
});

test("Claude SSE: reports the cache TTL the provider applied, and keeps it for cache-only reads", async () => {
  const usage = async (u: Record<string, unknown>) => (await parseAnthropicStream(new Response(`data: ${JSON.stringify({ type: "message_start", message: { usage: u } })}\n\n`).body!)).usage;
  assert.deepEqual([
    (await usage({ input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 10, cache_creation: { ephemeral_1h_input_tokens: 10, ephemeral_5m_input_tokens: 0 } }))?.cacheTtlMs,
    (await usage({ input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 10, cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 10 } }))?.cacheTtlMs,
    (await usage({ input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 10 }))?.cacheTtlMs,
    (await usage({ input_tokens: 1, output_tokens: 1, cache_creation: { ephemeral_1h_input_tokens: 10, ephemeral_5m_input_tokens: 10 } }))?.cacheTtlMs,
  ], [3_600_000, 300_000, undefined, 300_000]);
});

test("OAuth payload uses the same cache-safe projection and preserves the handshake", async () => {
  const fetchBefore = globalThis.fetch;
  let body: Record<string, unknown> = {};
  globalThis.fetch = (async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return new Response('data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":2,"output_tokens":1}}\n\n');
  }) as typeof fetch;
  try {
    const provider = new AnthropicOAuthProvider({ accessToken: "fixture", refreshToken: "", expiresAt: Date.now() + 3600000 }, {});
    await provider.complete(request());
    const system = body.system as { text: string; cache_control?: unknown }[];
    assert.equal(system[0]?.text, "You are Claude Code, Anthropic's official CLI for Claude.");
    assert.deepEqual(system[1]?.cache_control, { type: "ephemeral" });
    assert.equal((body.messages as { role: string }[]).at(-1)?.role, "system");
  } finally { globalThis.fetch = fetchBefore; }
});

test("OAuth keeps the configured hour-long cache after included quota is exhausted", async () => {
  const before = globalThis.fetch;
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response('data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n', {
      headers: { "anthropic-ratelimit-unified-5h-utilization": "1" },
    });
  }) as typeof fetch;
  try {
    const provider = new AnthropicOAuthProvider({ accessToken: "fixture", refreshToken: "", expiresAt: Date.now() + 3600000 }, { TALOS_CLAUDE_CACHE_TTL: "1h" });
    await provider.complete(request());
    await provider.complete(request());
    const system = bodies[1]!.system as { cache_control?: unknown }[];
    assert.deepEqual(system[1]?.cache_control, { type: "ephemeral", ttl: "1h" });
  } finally { globalThis.fetch = before; }
});
