import { test } from "node:test";
import assert from "node:assert/strict";
import { INTERRUPTED_TOOL_RESULT, interruptedToolResults } from "../src/core/interrupted-tools.js";
import { callsAfterQuestion, skippedAfterQuestion } from "../src/core/question-batch.js";
import type { Message, ToolCallPart } from "../src/core/types.js";

const call = (id: string, name: string): ToolCallPart => ({ type: "tool_call", id, name, input: {} }) as unknown as ToolCallPart;

test("interrupted-tools: chiude le chiamate rimaste senza risultato dicendo che possono essere gia' avvenute", () => {
  const history: Message[] = [
    { role: "user", content: [{ type: "text", text: "committa" }] },
    { role: "assistant", content: [{ type: "text", text: "ok" }, call("a", "bash"), call("b", "edit_file")] },
  ];
  const closing = interruptedToolResults(history);
  assert.equal(closing?.role, "tool");
  assert.deepEqual(closing?.content.map(part => part.type === "tool_result" ? [part.callId, part.isError] : []), [["a", true], ["b", true]]);
  assert.match(INTERRUPTED_TOOL_RESULT, /may already have run/);
  assert.equal(interruptedToolResults([...history, closing!]), undefined);
  assert.equal(interruptedToolResults([{ role: "assistant", content: [{ type: "text", text: "fatto" }] }]), undefined);
  assert.equal(interruptedToolResults([]), undefined);
});

test("question-batch: dopo ask_user le altre azioni della stessa risposta non partono", () => {
  const calls = [call("1", "read_file"), call("2", "ask_user"), call("3", "bash"), call("4", "write_file")];
  assert.deepEqual([...callsAfterQuestion(calls, item => item.name)], ["3", "4"]);
  assert.deepEqual([...callsAfterQuestion([call("1", "bash")], item => item.name)], []);
  assert.deepEqual([...callsAfterQuestion([call("1", "execute"), call("2", "bash")], () => "ask_user")], ["2"]);
  const skipped = skippedAfterQuestion(calls[2]!);
  assert.equal(skipped.callId, "3");
  assert.equal(skipped.isError, true);
  assert.match(skipped.output, /decide again/);
});
