import type { ToolCallPart, ToolResultPart } from "./types.js";

const QUESTION_TOOLS = new Set(["ask_user"]);

export const SKIPPED_AFTER_QUESTION = "Not run: this call came after a question to the user in the same reply. Read the answer first, then decide again whether it is still needed.";

export function callsAfterQuestion(calls: readonly ToolCallPart[], nameOf: (call: ToolCallPart) => string): ReadonlySet<string> {
  const question = calls.findIndex(call => QUESTION_TOOLS.has(nameOf(call)));
  return new Set(question < 0 ? [] : calls.slice(question + 1).map(call => call.id));
}

export function skippedAfterQuestion(call: ToolCallPart): ToolResultPart {
  return { type: "tool_result", callId: call.id, output: SKIPPED_AFTER_QUESTION, isError: true };
}
