import { test } from "node:test";
import assert from "node:assert/strict";
import type { JevClient, JevOutcome } from "../src/fusion/jev.js";
import { focusPolicy, type FocusTiming } from "../src/fusion/focus-prefetch.js";

const TOOLS = ["read_file", "edit_file", "bash", "computer_inspect", "computer_activate", "computer_batch"];
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function slowJev(delayMs: number, seen: unknown[]): JevClient {
  return {
    transport: { kind: "openai-decisions", url: "x", model: "gpt-6-luna", authorization: "" },
    async ask(state, questions): Promise<JevOutcome> {
      seen.push(state);
      await sleep(delayMs);
      const criteria = (questions["select"] as { criteria: Record<string, string> }).criteria;
      const labels = Object.keys(criteria);
      const choice = labels.find(label => label !== "escalate")!;
      const probabilities = Object.fromEntries(labels.map(label => [label, label === choice ? 0.9 : 0.1 / (labels.length - 1)]));
      return { ok: true, result: { model: "gpt-6-luna", answers: { select: { type: "choice", choice, probabilities, confidence: 0.9 } }, inputTokens: 1, latencyMs: delayMs } };
    },
  };
}

function setup(delayMs: number) {
  const seen: unknown[] = [];
  const timings: FocusTiming[] = [];
  const signal = new AbortController().signal;
  const policy = focusPolicy({ jev: slowJev(delayMs, seen), task: "apri Claude", rejection: "no", budget: 8, signal,
    onDecision: timing => timings.push(timing) });
  return { policy, seen, timings, signal };
}

test("the next focus is asked while the tools run, so the next step does not wait for the decision model", async () => {
  const { policy, seen, timings, signal } = setup(200);
  assert.ok(await policy.beforeStep({ step: 0, tools: TOOLS, signal }));
  policy.onToolCalls!({ step: 0, tools: ["computer_inspect"] });
  await sleep(300);
  policy.afterStep!({ step: 0, tools: ["computer_inspect"], errors: 0, final: false });
  assert.ok(await policy.beforeStep({ step: 1, tools: TOOLS, signal }));
  assert.equal(seen.length, 2);
  assert.equal(timings[0]!.prefetched, false);
  assert.ok(timings[0]!.waitMs >= 150);
  assert.equal(timings[1]!.prefetched, true);
  assert.ok(timings[1]!.waitMs < 50, `waited ${timings[1]!.waitMs} ms`);
  assert.deepEqual((seen[1] as { previous_steps: unknown[] }).previous_steps, [{ focus: timings[0]!.focus, tools: ["computer_inspect"], errors: 0 }]);
});

test("a tool error discards the speculative decision and asks again with the real history", async () => {
  const { policy, seen, timings, signal } = setup(20);
  await policy.beforeStep({ step: 0, tools: TOOLS, signal });
  policy.onToolCalls!({ step: 0, tools: ["bash"] });
  policy.afterStep!({ step: 0, tools: ["bash"], errors: 1, final: false });
  await policy.beforeStep({ step: 1, tools: TOOLS, signal });
  assert.equal(seen.length, 3);
  assert.equal(timings[1]!.prefetched, false);
  assert.equal((seen[2] as { previous_steps: { errors: number }[] }).previous_steps[0]!.errors, 1);
});

test("the focus budget also counts speculative decisions", async () => {
  const seen: unknown[] = [];
  const signal = new AbortController().signal;
  const policy = focusPolicy({ jev: slowJev(1, seen), task: "t", rejection: "no", budget: 2, signal });
  await policy.beforeStep({ step: 0, tools: TOOLS, signal });
  policy.onToolCalls!({ step: 0, tools: ["bash"] });
  policy.afterStep!({ step: 0, tools: ["bash"], errors: 0, final: false });
  await policy.beforeStep({ step: 1, tools: TOOLS, signal });
  policy.onToolCalls!({ step: 1, tools: ["bash"] });
  policy.afterStep!({ step: 1, tools: ["bash"], errors: 0, final: false });
  assert.equal(await policy.beforeStep({ step: 2, tools: TOOLS, signal }), null);
  assert.equal(seen.length, 2);
});
