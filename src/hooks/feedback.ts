import type { EventOutcome } from "../extensions/types.js";
import type { ToolResultPart } from "../core/types.js";

export function withHookFeedback(part: ToolResultPart, outcomes: readonly EventOutcome[]): ToolResultPart {
  const feedback = outcomes.flatMap(outcome => outcome.systemAppend ? [outcome.systemAppend] : outcome.block ? [outcome.reason || "Hook: risultato da esaminare."] : []).join("\n");
  return feedback ? { ...part, output: part.output + "\n\n[HOOK_CONTEXT]\n" + feedback, ...(part.content ? { content: [...part.content, { type: "text" as const, text: feedback }] } : {}) } : part;
}

export function mergeToolResults(original: ToolResultPart, outcomes: readonly EventOutcome[]): ToolResultPart {
  let part = original;
  for (const { result } of outcomes) {
    if (!result) continue;
    if (part === original || !result.output.startsWith(original.output)) { part = { ...result, callId: original.callId }; continue; }
    const added = result.content?.slice(original.content?.length ?? 0) ?? [];
    part = { ...part, output: part.output + result.output.slice(original.output.length), ...(part.content ? { content: [...part.content, ...added] } : {}) };
  }
  return part;
}
