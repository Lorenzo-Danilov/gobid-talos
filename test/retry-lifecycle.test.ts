import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import type { CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";
import { RetryProvider, type RetryConfig } from "../src/providers/retry.js";

const config: RetryConfig = {
  maxRetries: 2, baseDelayMs: 1, timeoutMs: 0,
  networkMaxRetries: 3, networkRetryDelayMs: 1,
  overloadMaxAttempts: 3, overloadBaseDelayMs: 1, overloadMaxDelayMs: 1,
};
const failed = (text = "fetch failed"): ModelTurn => ({ text, toolCalls: [], stopReason: "error" });
const success: ModelTurn = { text: "concluso", toolCalls: [], stopReason: "end" };
const request = (signal: AbortSignal): CompletionRequest => ({
  system: "", model: "test", messages: [], tools: [], maxTokens: 100, signal,
});
function provider(complete: Provider["complete"]): Provider {
  return { id: "test", models: ["test"], complete };
}

test("retry: stop durante il backoff non avvia un'altra richiesta", async () => {
  for (const text of ["fetch failed", "HTTP 429: slow down", "HTTP 529: overloaded"]) {
    const controller = new AbortController();
    let calls = 0;
    const retry = new RetryProvider(provider(async () => { calls++; return failed(text); }), config);
    const result = await retry.complete({
      ...request(controller.signal),
      onActivity: () => controller.abort(),
    });
    assert.equal(calls, 1, text);
    assert.equal(result.stopReason, "error");
  }
});

test("retry: nessun listener abort resta dopo attese e tentativi riusciti", async () => {
  const controller = new AbortController();
  let calls = 0;
  const retry = new RetryProvider(provider(async () => ++calls < 4 ? failed() : success), config);
  await retry.complete(request(controller.signal));
  assert.equal(calls, 4);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("retry: un errore dopo delta di testo o tool non riproduce lo stream", async () => {
  for (const channel of ["text", "tool", "reasoning"] as const) {
    const deltas: string[] = [];
    let calls = 0;
    const retry = new RetryProvider(provider(async (req) => {
      calls++;
      if (channel === "text") req.onDelta?.("prima parte");
      else if (channel === "reasoning") req.onReasoning?.("analisi gia' iniziata");
      else req.onToolDelta?.({ id: "call-1", name: "write_file", index: 0, delta: "{" });
      return calls === 1 ? failed() : success;
    }), config);
    const result = await retry.complete({
      ...request(new AbortController().signal),
      onDelta: (delta) => deltas.push(delta),
      onToolDelta: (delta) => deltas.push(delta.id),
      onReasoning: (delta) => deltas.push(delta),
    });
    assert.equal(calls, 1, channel);
    assert.equal(deltas.length, 1, channel);
    assert.equal(result.stopReason, "error");
  }
});

test("retry: late reasoning and activity from a settled attempt are ignored", async () => {
  let previous!: CompletionRequest;
  const events: string[] = [];
  const retry = new RetryProvider(provider(async req => { previous = req; return success; }), config);
  await retry.complete({ ...request(new AbortController().signal),
    onReasoning: text => events.push(text), onActivity: text => events.push(text) });
  previous.onReasoning?.("stale reasoning");
  previous.onActivity?.("stale activity");
  assert.deepEqual(events, []);
});

test("retry: anche un'eccezione dopo output resta visibile senza replay", async () => {
  let calls = 0;
  const retry = new RetryProvider(provider(async (req) => {
    calls++;
    req.onDelta?.("parte gia' consegnata");
    throw new Error("ECONNRESET");
  }), config);
  await assert.rejects(retry.complete({
    ...request(new AbortController().signal), onDelta: () => {},
  }), /ECONNRESET/);
  assert.equal(calls, 1);
});

test("retry: sola attivita' e delta vuoti consentono il recupero", async () => {
  let calls = 0;
  const retry = new RetryProvider(provider(async (req) => {
    calls++;
    req.onActivity?.("connessione");
    req.onDelta?.("");
    return calls === 1 ? failed() : success;
  }), config);
  assert.equal((await retry.complete({
    ...request(new AbortController().signal), onDelta: () => {},
  })).stopReason, "end");
  assert.equal(calls, 2);
});

test("stalled streams reconnect with bounded retries even when the provider ignores abort", async () => {
  let calls = 0;
  const attempts: CompletionRequest[] = [];
  const events: string[] = [];
  const retry = new RetryProvider(provider(async req => {
    attempts.push(req);
    if (++calls < 3) return new Promise<ModelTurn>(() => {});
    req.onDelta?.("recuperato");
    return success;
  }), { ...config, streamIdleTimeoutMs: 15, streamMaxRetries: 2 });
  const controller = new AbortController();
  const result = await retry.complete({ ...request(controller.signal), onDelta: text => events.push(text) });
  attempts[0]!.onDelta?.("stale");
  assert.equal(result.stopReason, "end");
  assert.equal(calls, 3);
  assert.deepEqual(events, ["recuperato"]);
  assert.equal(attempts[0]!.signal.aborted, true);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("continuous output resets idle timeout without requiring a consumer callback", async () => {
  let calls = 0;
  const retry = new RetryProvider(provider(async req => {
    calls++;
    for (let i = 0; i < 6; i++) {
      await new Promise(resolve => setTimeout(resolve, 8));
      req.onReasoning?.("thinking");
    }
    return success;
  }), { ...config, streamIdleTimeoutMs: 35 });
  assert.equal((await retry.complete(request(new AbortController().signal))).stopReason, "end");
  assert.equal(calls, 1);
});

test("stalled output is not replayed and exhaustion stops after the configured budget", async () => {
  for (const output of [false, true]) {
    let calls = 0;
    const retry = new RetryProvider(provider(async req => {
      calls++;
      if (output) req.onToolDelta?.({ id: "t", index: 0, name: "write_file", delta: "{" });
      return new Promise<ModelTurn>(() => {});
    }), { ...config, streamIdleTimeoutMs: 10, streamMaxRetries: 1 });
    const result = await retry.complete(request(new AbortController().signal));
    assert.equal(result.stopReason, "error");
    assert.deepEqual(result.toolCalls, []);
    assert.equal(calls, output ? 1 : 2);
  }
});

test("user cancellation interrupts a hung stream immediately without retry", async () => {
  let calls = 0;
  const controller = new AbortController();
  const retry = new RetryProvider(provider(async () => {
    calls++;
    controller.abort();
    return new Promise<ModelTurn>(() => {});
  }), { ...config, streamIdleTimeoutMs: 1000 });
  await assert.rejects(retry.complete(request(controller.signal)), /interrotta/);
  assert.equal(calls, 1);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("activity labels alone do not keep a stalled stream alive", async () => {
  let interval: ReturnType<typeof setInterval> | undefined;
  const retry = new RetryProvider(provider(async req => {
    interval = setInterval(() => req.onActivity?.("ragiono…"), 2);
    return new Promise<ModelTurn>(() => {});
  }), { ...config, streamIdleTimeoutMs: 15, streamMaxRetries: 0 });
  try {
    const result = await retry.complete({ ...request(new AbortController().signal), onActivity: () => {} });
    assert.equal(result.stopReason, "error");
    assert.match(result.text, /riconnessione esauriti/);
  } finally { clearInterval(interval); }
});

test("default stalled stream budget allows ten reconnections and then stops", async () => {
  let calls = 0;
  const retry = new RetryProvider(provider(async () => {
    calls++;
    return new Promise<ModelTurn>(() => {});
  }), { ...config, streamIdleTimeoutMs: 2, networkRetryDelayMs: 0 });
  const activities: string[] = [];
  const result = await retry.complete({ ...request(new AbortController().signal), onActivity: text => activities.push(text) });
  assert.equal(calls, 11);
  assert.equal(result.stopReason, "error");
  assert.equal(activities.length, 10);
  assert.match(activities.at(-1)!, /10\/10/);
});

test("transport heartbeats keep a slow live request alive without inventing tokens or restarting it", async () => {
  let calls = 0;
  const events: Array<{ phase: string; attempt?: number }> = [];
  const retry = new RetryProvider(provider(async req => {
    calls++;
    req.onTransport?.({ phase: "connected" });
    for (let i = 0; i < 8; i++) {
      await new Promise(resolve => setTimeout(resolve, 8));
      req.onTransport?.({ phase: "data", bytes: 12 });
    }
    req.onDelta?.("finally");
    return success;
  }), { ...config, streamIdleTimeoutMs: 35, firstTokenTimeoutMs: 250 });
  const result = await retry.complete({ ...request(new AbortController().signal), onTransport: e => events.push(e) });
  assert.equal(result.stopReason, "end"); assert.equal(calls, 1);
  assert.equal(events.filter(e => e.phase === "attempt").length, 1);
  assert.equal(events.filter(e => e.phase === "data").length, 8);
  assert.ok(events.every(e => e.attempt === 1));
});

test("first-token deadline stops a live empty stream once, without replaying it", async () => {
  let calls = 0, interval: ReturnType<typeof setInterval> | undefined;
  const retry = new RetryProvider(provider(async req => {
    calls++;
    req.onTransport?.({ phase: "connected" });
    interval = setInterval(() => req.onTransport?.({ phase: "data", bytes: 5 }), 5);
    return new Promise<ModelTurn>(() => {});
  }), { ...config, streamIdleTimeoutMs: 100, firstTokenTimeoutMs: 35 });
  try {
    const result = await retry.complete(request(new AbortController().signal));
    assert.equal(calls, 1); assert.equal(result.stopReason, "error");
    assert.match(result.text, /primo token/); assert.match(result.text, /non viene riavviata/);
  } finally { clearInterval(interval); }
});

test("first-token deadline is cleared when real output begins", async () => {
  const retry = new RetryProvider(provider(async req => {
    req.onDelta?.("start");
    await new Promise(resolve => setTimeout(resolve, 45));
    return success;
  }), { ...config, streamIdleTimeoutMs: 200, firstTokenTimeoutMs: 15 });
  assert.equal((await retry.complete(request(new AbortController().signal))).stopReason, "end");
});

test("waiting for a first token uses a concise activity label instead of connection diagnostics", async () => {
  const activities: string[] = [];
  const retry = new RetryProvider(provider(async req => {
    req.onTransport?.({ phase: "connected" });
    req.onActivity?.("ragiono…");
    return success;
  }), config);
  await retry.complete({ ...request(new AbortController().signal), onActivity: label => activities.push(label) });
  assert.equal(activities.length, 1);
  assert.equal(activities[0], "Attesa token");
});
