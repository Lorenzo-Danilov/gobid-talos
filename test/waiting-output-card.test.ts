import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";

test("first output indicator animates without entering the saved transcript and disappears on output", () => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { running: boolean; awaitingFirstOutput: boolean; frame: number;
    waitingOutputCard(columns: number): readonly string[]; runAbort?: AbortController };
  probe.running = true; probe.awaitingFirstOutput = true; probe.frame = 0;
  const first = probe.waitingOutputCard(80);
  probe.frame = 3;
  assert.notDeepEqual(probe.waitingOutputCard(80), first);
  input.setGenerationProgress({ active: true, phase: "waiting", tokens: 0, estimated: false });
  assert.equal(probe.waitingOutputCard(80).length, 2);
  input.setGenerationProgress({ active: true, phase: "reasoning", tokens: 1, estimated: true });
  assert.deepEqual(probe.waitingOutputCard(80), []);
  for (const state of ["text", "tool", "abort", "done"] as const) {
    probe.awaitingFirstOutput = true;
    if (state === "text") input.markResponseStarted();
    if (state === "tool") input.setGenerationProgress({ active: true, phase: "tool", tokens: 0, estimated: false });
    if (state === "abort") { probe.runAbort = new AbortController(); probe.runAbort.abort(); }
    if (state === "done") { probe.runAbort = undefined; probe.running = false; }
    assert.deepEqual(probe.waitingOutputCard(80), [], state);
  }
});
