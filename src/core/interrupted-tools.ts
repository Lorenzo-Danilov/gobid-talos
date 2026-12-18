import type { Message, ToolResultPart } from "./types.js";

export const INTERRUPTED_TOOL_RESULT = "Tool result unavailable: Talos stopped or crashed while this call was running, so it may already have run. Outcome unknown: check the current state before repeating it, and do not assume it succeeded or failed.";

export function interruptedToolResults(history: readonly Message[]): Message | undefined {
  const last = history.at(-1);
  if (!last || last.role !== "assistant") return undefined;
  const calls = last.content.flatMap(part => part.type === "tool_call" ? [part.id] : []);
  if (!calls.length) return undefined;
  const results: ToolResultPart[] = calls.map(callId => ({ type: "tool_result", callId, output: INTERRUPTED_TOOL_RESULT, isError: true }));
  return { role: "tool", content: results };
}
