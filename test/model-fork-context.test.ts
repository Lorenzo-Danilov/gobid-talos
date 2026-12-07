import { test } from "node:test";
import assert from "node:assert/strict";
import { modelForkMessages } from "../src/core/model-fork-context.js";
import type { Message } from "../src/core/types.js";

test("fork keeps completed tool protocol and removes only the pending tool-step suffix", () => {
  const history: Message[] = [
    { role: "user", content: [{ type: "text", text: "Request" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "read", name: "read_file", input: { path: "file" } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "read", output: "contents", isError: false }] },
    { role: "assistant", content: [{ type: "tool_call", id: "current", name: "model_complete", input: { prompt: "Question" } }, { type: "tool_call", id: "parallel", name: "read_file", input: {} }] },
    { role: "tool", content: [{ type: "tool_result", callId: "parallel", output: "partial", isError: false }] },
  ];
  const before = JSON.stringify(history), snapshot = modelForkMessages(history);
  assert.deepEqual(snapshot, history.slice(0, 3)); assert.equal(snapshot[2]?.role, "tool");
  const call = snapshot[1]!.content[0]; if (call.type === "tool_call") call.input.path = "changed";
  assert.equal(JSON.stringify(history), before);
  history.push({ role: "tool", content: [{ type: "tool_result", callId: "current", output: "completed", isError: false }] });
  assert.deepEqual(modelForkMessages(history), history);
});

test("fork refuses malformed tool results before making a provider request", () => {
  assert.throws(() => modelForkMessages([{ role: "tool", content: [{ type: "tool_result", callId: "unknown", output: "orphan", isError: false }] }]), /senza chiamata/);
});
