import { test } from "node:test";
import assert from "node:assert/strict";
import { brokenToolArgsMessage, classifyBrokenToolArgs } from "../src/core/tool-args-integrity.js";
import type { ToolCallPart } from "../src/core/types.js";
import { ReviewStore } from "../src/tui/review-store.js";

const broken: ToolCallPart = { type: "tool_call", id: "c1", name: "execute", input: {}, inputTruncatedChars: 2114 };
const fine: ToolCallPart = { type: "tool_call", id: "c2", name: "read_file", input: { path: "a" } };

test("unreadable arguments are a truncation only when the turn hit max_tokens", () => {
  const truncated = classifyBrokenToolArgs([broken, fine], "max_tokens");
  assert.equal(truncated[0]!.inputMalformed, undefined);
  assert.match(brokenToolArgsMessage(truncated[0]!), /argomenti troncati: 2114 caratteri[^]*limite di output[^]*append=true/);

  const malformed = classifyBrokenToolArgs([broken, fine], "tool_use");
  assert.equal(malformed[0]!.inputMalformed, true);
  assert.equal(malformed[1], fine);
  const message = brokenToolArgsMessage(malformed[0]!);
  assert.match(message, /JSON degli argomenti non valido \(2114 caratteri/);
  assert.match(message, /direttamente/);
  assert.doesNotMatch(message, /troncat/);
});

test("calls with readable arguments are returned unchanged", () => {
  const calls = [fine];
  assert.equal(classifyBrokenToolArgs(calls, "tool_use"), calls);
});

test("a call to redo is shown as stopped, a real failure as an error", () => {
  const store = new ReviewStore();
  for (const [id, meta] of [["retry", { talosArgsRetry: true }], ["fail", undefined]] as const) {
    store.record({ type: "tool_call", call: { ...broken, id } });
    store.record({ type: "tool_result", result: { type: "tool_result", callId: id, output: "x", isError: true, ...(meta ? { _meta: meta } : {}) } });
  }
  assert.equal(store.toolEntry("retry")?.state, "stopped");
  assert.equal(store.toolEntry("fail")?.state, "error");
});
