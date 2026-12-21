import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeObject, parseJudgeText, readJudgeReply } from "../src/core/judge-reply.js";
import type { ModelTurn } from "../src/core/types.js";

const turn = (patch: Partial<ModelTurn> = {}): ModelTurn => ({ text: '{"decision":"stop"}', toolCalls: [], stopReason: "end", ...patch });

test("a complete JSON answer is read with or without a code fence", () => {
  assert.deepEqual(readJudgeReply(turn()).value, { decision: "stop" });
  assert.deepEqual(readJudgeReply(turn({ text: '```json\n{"decision":"stop"}\n```' })).value, { decision: "stop" });
});

test("an interrupted answer is a failure even when its text looks like a verdict", () => {
  assert.match(readJudgeReply(turn({ stopReason: "max_tokens" })).failure!, /troncata/);
  assert.match(readJudgeReply(turn({ refusal: { reason: "refusal" } })).failure!, /rifiutato/);
  assert.match(readJudgeReply(turn({ stopReason: "error", text: "  rate\nlimit " })).failure!, /errore del provider: rate limit/);
  assert.match(readJudgeReply(turn({ toolCalls: [{ type: "tool_call", id: "1", name: "bash", input: {} }] })).failure!, /incompleta/);
  assert.throws(() => judgeObject(turn({ stopReason: "max_tokens" })), /troncata/);
});

test("prose around the JSON is accepted only where the caller allows it", () => {
  const text = 'Ecco: {"complete":true} fine';
  assert.match(parseJudgeText(text).failure!, /non valido/);
  assert.deepEqual(parseJudgeText(text, { embedded: true }).value, { complete: true });
  for (const value of ["", "null", "[]", "3"]) assert.ok(parseJudgeText(value).failure, value);
});
