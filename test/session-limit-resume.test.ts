import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import type { CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";
import { RetryProvider } from "../src/providers/retry.js";

const config = { maxRetries: 0, baseDelayMs: 0, timeoutMs: 5 };
const success: ModelTurn = { text: "ripreso", toolCalls: [], stopReason: "end" };
const request = (signal: AbortSignal): CompletionRequest => ({ system: "", messages: [], tools: [], model: "m", maxTokens: 100, signal });
const failure = (resetAt?: number, id = "5h"): ModelTurn => ({
  text: "usage limit reached", toolCalls: [], stopReason: "error",
  limits: { providerId: "claude-code", capturedAt: Date.now(), windows: [
    { id, label: id, status: "rejected", ...(resetAt !== undefined ? { resetAt } : {}) },
  ] },
});

for (const throws of [false, true]) {
  test(`session reset resumes the same request (${throws ? "thrown" : "returned"})`, async () => {
    const controller = new AbortController();
    const labels: string[] = [];
    let calls = 0;
    let resetAt = 0;
    const req = request(controller.signal);
    const raw: Provider = { id: "claude-code", models: [], complete: async (received) => {
      assert.equal(received.messages, req.messages);
      if (++calls === 1) {
        resetAt = Date.now() + 40;
        if (throws) throw new Error(`You've hit your session limit resets_at=${resetAt}`);
        return failure(resetAt);
      }
      assert.ok(Date.now() >= resetAt);
      return success;
    } };
    const result = await new RetryProvider(raw, config).complete({ ...req, onActivity: label => labels.push(label) });
    assert.equal(result, success);
    assert.equal(calls, 2);
    assert.match(labels[0]!, /5 ore.*reset alle.*riprendo automaticamente.*Esc/);
    assert.match(labels.at(-1)!, /riprendo automaticamente il lavoro/);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });
}

test("cancel during a five-hour wait never sends another request", async () => {
  const controller = new AbortController();
  let calls = 0;
  const raw: Provider = { id: "claude-code", models: [], complete: async () => { calls++; return failure(Date.now() + 18_000_000); } };
  const result = await new RetryProvider(raw, config).complete({ ...request(controller.signal), onActivity: () => controller.abort() });
  assert.equal(calls, 1);
  assert.equal(result.stopReason, "error");
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("missing, past, invalid and weekly resets do not auto-resume", async () => {
  for (const result of [failure(), failure(Date.now() - 1), failure(Infinity), failure(Date.now() + 1000, "7d")]) {
    let calls = 0;
    const raw: Provider = { id: "claude-code", models: [], complete: async () => { calls++; return result; } };
    await new RetryProvider(raw, config).complete({ ...request(new AbortController().signal), onActivity: () => assert.fail("must not wait") });
    assert.equal(calls, 1);
  }
});

test("partial streams and explicit opt-out never replay requests", async () => {
  for (const mode of ["text", "tool", "disabled"] as const) {
    let calls = 0;
    const raw: Provider = { id: "claude-code", models: [], complete: async req => {
      calls++;
      if (mode === "text") req.onDelta?.("partial");
      if (mode === "tool") req.onToolDelta?.({ id: "call-1", name: "write_file", index: 0, delta: "{" });
      return failure(Date.now() + 1000);
    } };
    await new RetryProvider(raw, { ...config, autoResumeSession: mode !== "disabled" }).complete({
      ...request(new AbortController().signal), onDelta: () => {}, onToolDelta: () => {}, onActivity: () => assert.fail("must not wait"),
    });
    assert.equal(calls, 1);
  }
});

test("Claude aggregate unified rejection does not block 5h auto-resume", async () => {
  for (const weekly of [false, true]) {
    const controller = new AbortController();
    let calls = 0;
    let notices = 0;
    const raw: Provider = { id: "claude-code", models: [], complete: async () => {
      calls++;
      const resetAt = Date.now() + 18_000_000;
      return { text: "usage limit reached", toolCalls: [], stopReason: "error", limits: {
        providerId: "claude-code", capturedAt: Date.now(), windows: [
          { id: "5h", label: "5h", status: "rejected", resetAt },
          { id: "unified", label: "unified", status: "rejected", resetAt },
          { id: "7d", label: "7d", status: weekly ? "rejected" : "allowed", utilization: weekly ? 1 : 0.23 },
        ],
      } };
    } };
    await new RetryProvider(raw, config).complete({ ...request(controller.signal), onActivity: () => { notices++; controller.abort(); } });
    assert.equal(notices, weekly ? 0 : 1);
    assert.equal(calls, 1);
  }
});
