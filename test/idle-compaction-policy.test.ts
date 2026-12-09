import { test } from "node:test";
import assert from "node:assert/strict";
import { PROVIDER_CATALOG } from "../src/providers/catalog.js";
import { parseResponsesStream } from "../src/providers/openai-oauth.js";
import type { SessionUsageRecord } from "../src/core/session-usage.js";
import { idleCompactionPolicy } from "../src/tui/idle-compaction-policy.js";
import { IdleCacheCompaction } from "../src/tui/idle-cache-compaction.js";

function record(providerId: string): SessionUsageRecord {
  return { id: "request", sessionId: "session", model: `${providerId}/model`, providerId, at: 0,
    usage: { inputTokens: 40_000, outputTokens: 100 } };
}

test("every catalog provider and OAuth login compacts idle sessions without needing a cache-hit counter", async () => {
  for (const provider of new Set([...PROVIDER_CATALOG.map(p => p.id), "chatgpt", "claude-code", "gemini-cli", "custom-provider"])) {
    let now = 0;
    const reasons: string[] = [];
    const usage = record(provider);
    const scheduler = new IdleCacheCompaction(() => ({ sessionId: "session", model: usage.model, head: "head",
      enabled: true, idle: true, record: usage }), async reason => { reasons.push(reason); }, r => idleCompactionPolicy(r, {}), () => now);
    await scheduler.tick(); now = 239_999; await scheduler.tick(); assert.deepEqual(reasons, [], provider);
    now = 240_000; await scheduler.tick(); assert.deepEqual(reasons, ["idle"], provider);
    now = 999_999; await scheduler.tick(); assert.equal(reasons.length, 1, provider);
  }
});

test("provider overrides take precedence, zero disables fallback, invalid values retain defaults", () => {
  assert.deepEqual(idleCompactionPolicy(record("chatgpt"), {
    TALOS_IDLE_COMPACT_AFTER_MS: "600000", TALOS_IDLE_COMPACT_AFTER_MS_CHATGPT: "240000",
    TALOS_PROMPT_CACHE_TTL_MS: "3600000", TALOS_PROMPT_CACHE_TTL_MS_CHATGPT: "300000",
  }), { cacheTtlMs: 300_000, idleAfterMs: 240_000 });
  assert.deepEqual(idleCompactionPolicy(record("openrouter"), { TALOS_IDLE_COMPACT_AFTER_MS: "0" }), {});
  assert.deepEqual(idleCompactionPolicy(record("google"), { TALOS_IDLE_COMPACT_AFTER_MS: "NaN" }), { idleAfterMs: 240_000 });
  assert.equal(idleCompactionPolicy(record("claude-code"), {}).cacheTtlMs, 300_000);
  assert.equal(idleCompactionPolicy(record("claude-code"), { TALOS_CLAUDE_CACHE_TTL: "1h" }).cacheTtlMs, 3_600_000);
});

test("a restored old conversation waits for a full idle interval instead of starting immediately", async () => {
  const usage = record("chatgpt"); let now = 10_000_000, runs = 0;
  const scheduler = new IdleCacheCompaction(() => ({ sessionId: "session", model: usage.model, head: "head",
    enabled: true, idle: true, record: usage }), async () => { runs++; }, r => idleCompactionPolicy(r, {}), () => now);
  await scheduler.tick(); assert.equal(runs, 0);
  now += 240_000; await scheduler.tick(); assert.equal(runs, 1);
});

test("Responses reports effective minimum cache TTLs and never mistakes maximum retention for a deadline", async () => {
  for (const [options, retention, expected] of [
    [{ ttl: "30m" }, undefined, 1_800_000], [{ ttl: "12h" }, undefined, 43_200_000],
    [undefined, "24h", undefined], [{ ttl: "unexpected" }, undefined, undefined],
  ] as const) {
    const response = { status: "completed", prompt_cache_options: options, prompt_cache_retention: retention,
      usage: { input_tokens: 2000, output_tokens: 10, input_tokens_details: { cached_tokens: 1500 } } };
    const body = new Response(`data: ${JSON.stringify({ type: "response.completed", response })}\n\n`).body!;
    const result = await parseResponsesStream(body);
    assert.equal(result.usage?.cacheTtlMs, expected);
    assert.equal(result.usage?.cacheReadTokens, 1500);
  }
});

test("reported TTL beats configuration and uses the cache-specific completion notice", async () => {
  const usage = { ...record("chatgpt"), usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 1500, cacheTtlMs: 300_000 } };
  let now = 0; const reasons: string[] = [];
  const scheduler = new IdleCacheCompaction(() => ({ sessionId: "session", model: usage.model, head: "head",
    enabled: true, idle: true, record: usage }), async reason => { reasons.push(reason); },
    r => idleCompactionPolicy(r, { TALOS_PROMPT_CACHE_TTL_MS_CHATGPT: "3600000" }), () => now);
  await scheduler.tick(); now = 240_000; await scheduler.tick(); assert.deepEqual(reasons, ["cache"]);
});
