import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunTiming } from "../src/core/run-timing.js";
import type { CompletionRequest, Provider } from "../src/core/types.js";

const root = () => mkdtempSync(join(tmpdir(), "talos-timing-"));
const request: CompletionRequest = { system: "private instruction", messages: [], tools: [], model: "test",
  maxTokens: 100, signal: new AbortController().signal };

test("timing: records first output, usage and exceptions without persisting content", async () => {
  const dir = root();
  const timing = new RunTiming(dir, "test", {});
  let seen = "";
  const provider: Provider = { id: "test", models: ["test"], complete: async req => {
    req.onReasoning?.("private reasoning");
    req.onDelta?.("private answer");
    return { text: "private answer", toolCalls: [], stopReason: "end", usage: { inputTokens: 10, outputTokens: 2 } };
  } };
  await timing.provider(provider).complete({ ...request, onDelta: delta => { seen += delta; } });
  await assert.rejects(timing.provider({ ...provider, complete: async () => { throw new Error("private exception"); } }).complete(request));
  await timing.wait("question", async () => "private reply");
  timing.finish(false, true);
  const raw = readFileSync(join(dir, "test.jsonl"), "utf8");
  const rows = raw.trim().split("\n").map(line => JSON.parse(line));
  assert.ok(rows.every(row => row.type === "timing"));
  assert.equal(existsSync(join(dir, "timing")), false);
  const events = rows.map(row => row.data);
  assert.equal(seen, "private answer");
  assert.doesNotMatch(raw, /private/);
  assert.equal(events.filter(event => event.event === "provider_first_output").length, 1);
  assert.ok(events.some(event => event.usage?.inputTokens === 10));
  assert.equal(events.at(-1).outcome, "exception");
  assert.ok(events.every(event => event.durationMs === undefined || event.durationMs >= 0));
});

test("timing: opt-out and unavailable storage do not affect provider execution", async () => {
  for (const unavailable of [false, true]) {
    const dir = root();
    if (unavailable) mkdirSync(join(dir, "test.jsonl"));
    const timing = new RunTiming(dir, "test", unavailable ? {} : { TALOS_TIMING: "0" });
    const provider: Provider = { id: "test", models: [], complete: async () => ({ text: "ok", toolCalls: [], stopReason: "end" }) };
    assert.equal((await timing.provider(provider).complete(request)).text, "ok");
    timing.finish(false, false);
    if (!unavailable) assert.equal(existsSync(join(dir, "test.jsonl")), false);
  }
});

test("timing separates real retry attempts and transport from generated tokens without storing content", async () => {
  const { RetryProvider } = await import("../src/providers/retry.js");
  const dir = root(), timing = new RunTiming(dir, "retry-attempts", {});
  let calls = 0;
  const inner: Provider = { id: "test", models: [], complete: async req => {
    calls++;
    req.onTransport?.({ phase: "connected" });
    req.onTransport?.({ phase: "data", bytes: 123 });
    if (calls === 1) throw new Error("fetch failed");
    req.onDelta?.("private output");
    return { text: "private output", toolCalls: [], stopReason: "end" };
  } };
  const provider = new RetryProvider(inner, { maxRetries: 0, baseDelayMs: 0, timeoutMs: 0, networkMaxRetries: 1, networkRetryDelayMs: 0 });
  await timing.provider(provider).complete(request);
  timing.finish(false, false);
  const raw = readFileSync(join(dir, "retry-attempts.jsonl"), "utf8");
  const rows = raw.trim().split("\n").map(line => JSON.parse(line).data);
  assert.equal(rows.filter(row => row.event === "provider_start").length, 1);
  assert.deepEqual(rows.filter(row => row.event === "provider_attempt").map(row => row.attempt), [1, 2]);
  assert.equal(rows.find(row => row.event === "provider_first_output").attempt, 2);
  assert.equal(rows.find(row => row.event === "provider_end").httpAttempts, 2);
  assert.doesNotMatch(raw, /private/);
});

test("timing: preparation starts when a new input arrives, not at the end of the previous request", async () => {
  const dir = root(), timing = new RunTiming(dir, "idle-gap", {});
  const provider: Provider = { id: "test", models: [], complete: async () => ({ text: "ok", toolCalls: [], stopReason: "end" }) };
  const wrapped = timing.provider(provider);
  await wrapped.complete(request);
  await new Promise(resolve => setTimeout(resolve, 150));
  timing.event({ type: "user_message", id: "m1", text: "next", at: Date.now() });
  await wrapped.complete(request);
  await new Promise(resolve => setTimeout(resolve, 150));
  timing.event({ type: "team_message", teamId: "t", from: "peer", seq: 1 } as Parameters<RunTiming["event"]>[0]);
  await wrapped.complete(request);
  timing.finish(false, false);
  const rows = readFileSync(join(dir, "idle-gap.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line).data);
  const prepares = rows.filter(row => row.event === "prepare_end").map(row => row.durationMs as number);
  assert.equal(prepares.length, 3);
  for (const duration of prepares.slice(1)) assert.ok(duration < 100, `preparazione ${duration.toFixed(1)} ms include l'attesa`);
});

test("timing: events of the same instant are saved together and in order", async () => {
  const dir = root(), timing = new RunTiming(dir, "test", {}), file = join(dir, "test.jsonl");
  timing.event({ type: "tool_call", call: { type: "tool_call", id: "a", name: "read_file", input: {} } });
  timing.event({ type: "tool_result", result: { type: "tool_result", callId: "a", output: "ok" } });
  assert.equal(existsSync(file), false);
  await Promise.resolve();
  const events = () => readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line).data.event);
  assert.deepEqual(events(), ["run_start", "tool_start", "tool_end"]);
  timing.finish(false, false);
  assert.deepEqual(events().at(-1), "run_end");
});
