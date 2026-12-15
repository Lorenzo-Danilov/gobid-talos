import { test } from "node:test";
import assert from "node:assert/strict";
import { providerResetAt } from "../src/providers/provider-reset.js";
import { quotaLimitsFromError } from "../src/providers/quota-limits.js";
import { RetryProvider, isQuotaError, quotaMessage, withRetry } from "../src/providers/retry.js";
import { planLimitsFromHeaders } from "../src/providers/plan-limits.js";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { AnthropicProvider, parseAnthropicStream as anthropicStream } from "../src/providers/anthropic.js";
import { OpenAICompatProvider, parseOpenAiStream as compatStream } from "../src/providers/openai-compat.js";
import { parseResponsesStream } from "../src/providers/openai-oauth.js";
import type { CompletionRequest, PlanLimits, Provider } from "../src/core/types.js";

const now = Date.parse("2026-09-09T10:28:00Z");
const screenshot = "\x1b[31mYou've hit your session limit · resets 3:20pm (Europe/Rome)\x1b[0m\nContinuing automatically at 3:20pm · esc to cancel";
const request: CompletionRequest = { system: "", messages: [], tools: [], model: "m", maxTokens: 100, signal: new AbortController().signal };
const noRetry = { autoResumeSession: false, maxRetries: 0, baseDelayMs: 0, timeoutMs: 0, overloadMaxAttempts: 1 };

test("screenshot: recognizes contracted/curly quotes, ANSI and the provider's timezone", () => {
  for (const text of [screenshot, screenshot.replace("You've", "You’ve"), "Session limit reached", "usage_limit_reached"]) {
    assert.equal(isQuotaError(text), true);
  }
  for (const text of ["HTTP 429: rate limit reached for requests per minute", "You've hit your rate limit", "HTTP 529: overloaded_error", "401: invalid API key"]) {
    assert.equal(isQuotaError(text), false);
  }
  assert.equal(providerResetAt(screenshot, now), Date.parse("2026-09-09T13:20:00Z"));
  const limits = quotaLimitsFromError("claude-code", screenshot, undefined, now)!;
  assert.deepEqual(limits.windows, [{ id: "5h", label: "Limite 5 ore", status: "rejected", unit: "percent", resetAt: Date.parse("2026-09-09T13:20:00Z") }]);
});

test("reset times: midnight, 12am/pm, DST and invalid timezone", () => {
  assert.equal(providerResetAt("resets 12:10am (Europe/Rome)", Date.parse("2026-09-09T21:50:00Z")), Date.parse("2026-09-09T22:10:00Z"));
  assert.equal(providerResetAt("resets 12pm (UTC)", now), Date.parse("2026-09-09T12:00:00Z"));
  assert.equal(providerResetAt("resets 15:20 (Europe/Rome)", now), Date.parse("2026-09-09T13:20:00Z"));
  assert.equal(providerResetAt("resets 3:20am (Europe/Rome)", Date.parse("2026-03-28T23:30:00Z")), Date.parse("2026-03-29T01:20:00Z"));
  assert.equal(providerResetAt("resets 2:20am (Europe/Rome)", Date.parse("2026-03-28T23:30:00Z")), undefined);
  assert.equal(providerResetAt("resets 15:20 (Not/AZone)", now), undefined);
  assert.equal(providerResetAt("resets 25:00 (UTC)", now), undefined);
  assert.equal(providerResetAt("resets 3:99pm (UTC)", now), undefined);
});

test("reset times: structured fields, ISO and relative durations", () => {
  const at = Date.parse("2026-09-09T13:20:00Z");
  assert.equal(providerResetAt(`error: {"error":{"resets_at":${at / 1000}}}`, now), at);
  assert.equal(providerResetAt(`{"resetAt":${at}}`, now), at);
  assert.equal(providerResetAt('{"reset_at":"2026-09-09T13:20:00Z"}', now), at);
  assert.equal(providerResetAt("resets at 2026-09-09T15:20:00+02:00", now), at);
  assert.equal(providerResetAt('{"retry_after_seconds":120}', now), now + 120000);
  assert.equal(providerResetAt('{"retry_after_ms":1500}', now), now + 1500);
  assert.equal(providerResetAt("Please try again in 2h 5m", now), now + 7500000);
  assert.equal(providerResetAt("resets in 5 minutes", now), now + 300000);
  assert.equal(providerResetAt('{"reset_at":"nonsense"}', now), undefined);
});

test("quota metadata: provider headers win; an unknown window never becomes 5h", () => {
  const reported: PlanLimits = { providerId: "claude-code", capturedAt: now, windows: [
    { id: "5h", label: "Limite 5 ore", utilization: 0.99, resetAt: now + 1000 },
    { id: "7d", label: "Settimanale", utilization: 0.1, resetAt: now + 86400000 },
  ] };
  const limits = quotaLimitsFromError("claude-code", screenshot, reported, now)!;
  assert.equal(limits.windows[0]?.resetAt, now + 1000);
  assert.equal(limits.windows[0]?.status, "rejected");
  assert.deepEqual(limits.windows[1], reported.windows[1]);
  assert.equal(quotaLimitsFromError("chatgpt", 'usage_limit_reached {"resets_at":1790000000}', undefined, now)?.windows[0]?.id, "quota");
  assert.equal(quotaLimitsFromError("openai", "insufficient_quota", undefined, now), undefined);
});

test("invalid provider dates cannot crash quota reporting or create an unusable reset", () => {
  for (const raw of ['{"retry_after_seconds":1e300}', '{"retry_after_ms":1e309}', "resets in 999999999999999999999999999 hours"]) {
    assert.equal(providerResetAt(raw, now), undefined);
  }
  const headers = new Headers({ "anthropic-ratelimit-unified-5h-reset": "1e300", "anthropic-ratelimit-unified-5h-status": "rejected",
    "x-codex-primary-reset-after-seconds": "1e300", "x-codex-primary-used-percent": "100" });
  assert.equal(planLimitsFromHeaders("claude-code", headers)?.windows[0]?.resetAt, undefined);
  assert.equal(planLimitsFromHeaders("chatgpt", headers)?.windows[0]?.resetAt, undefined);
  const limits: PlanLimits = { providerId: "claude-code", capturedAt: now,
    windows: [{ id: "5h", label: "Limite 5 ore", status: "rejected", resetAt: 1e300 }] };
  assert.doesNotThrow(() => quotaMessage("claude-code", "usage limit reached", limits));
});

test("returned and thrown quota errors are reported without retry, even with retry disabled", async () => {
  for (const throws of [false, true]) {
    let calls = 0;
    const raw: Provider = { id: "claude-code", models: [], complete: async () => {
      calls++;
      if (throws) throw new Error(screenshot);
      return { text: screenshot, toolCalls: [], stopReason: "error" };
    } };
    const result = await withRetry(raw, noRetry).complete(request);
    assert.equal(calls, 1);
    assert.equal(result.stopReason, "error");
    assert.match(result.text, /Limite raggiunto.*Reset:/);
    assert.match(result.text, /Claude \(Pro\/Max\)/);
    assert.doesNotMatch(result.text, /\x1b/);
    assert.equal(result.limits?.windows[0]?.id, "5h");
  }
});

test("only failed turns are classified, not an assistant quoting the same message", async () => {
  const raw: Provider = { id: "claude-code", models: [], complete: async () => ({ text: screenshot, toolCalls: [], stopReason: "end" }) };
  const result = await withRetry(raw, noRetry).complete(request);
  assert.equal(result.text, screenshot);
  assert.equal(result.limits, undefined);
});

test("rejected overage alone is not an exhausted subscription", async () => {
  let calls = 0;
  const raw: Provider = { id: "claude-code", models: [], complete: async () => {
    calls++;
    return { text: "HTTP 429: slow down", toolCalls: [], stopReason: "error",
      limits: { providerId: "claude-code", capturedAt: now, windows: [{ id: "overage", label: "Overage", status: "rejected" }] } };
  } };
  const result = await new RetryProvider(raw, { ...noRetry, maxRetries: 1 }).complete(request);
  assert.equal(calls, 2);
  assert.doesNotMatch(result.text, /Limite raggiunto/);
});

test("HTTP failures preserve subscription and API rate-limit headers", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response("rate_limit_error", { status: 429, headers: {
    "anthropic-ratelimit-unified-5h-status": "rejected",
    "anthropic-ratelimit-unified-5h-reset": "1790000000",
    "anthropic-ratelimit-unified-7d-utilization": "0.25",
    "x-ratelimit-limit-requests": "100", "x-ratelimit-remaining-requests": "0",
  } })) as typeof fetch;
  try {
    const providers: Provider[] = [new AnthropicOAuthProvider({ accessToken: "test", refreshToken: "", expiresAt: 0 }, {}),
      new AnthropicProvider("test"), new OpenAICompatProvider("test", "Test", "http://localhost", "test")];
    for (const provider of providers) {
      const result = await withRetry(provider, noRetry).complete(request);
      assert.equal(result.stopReason, "error");
      assert.equal(result.limits?.windows.find(w => w.id === "5h")?.resetAt, 1790000000000);
      assert.equal(result.limits?.windows.find(w => w.id === "7d")?.utilization, 0.25);
      assert.match(result.text, /Limite raggiunto/);
    }
  } finally { globalThis.fetch = original; }
});

test("SSE errors retain reset metadata across Anthropic, ChatGPT and compatible providers", async () => {
  for (const parse of [anthropicStream, parseResponsesStream, compatStream]) {
    const body = new Response('data: {"type":"error","error":{"type":"usage_limit_reached","message":"Limit reached","resets_at":1790000000}}\n\n').body!;
    const turn = await parse(body);
    assert.equal(turn.stopReason, "error");
    assert.equal(providerResetAt(turn.text, now), 1790000000000);
  }
});
