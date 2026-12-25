import type { ToolCallPart } from "../core/types.js";
import { backgroundTaskId } from "./command-transcript.js";
import { getLanguage } from "./i18n.js";
import { userQuestionOutput } from "./live-output.js";
import type { ReviewEntry } from "./review-store.js";

const tasks = new WeakMap<object, { readonly output: string; readonly id: string | undefined }>();
const outputs = new WeakMap<ReviewEntry, { readonly language: ReturnType<typeof getLanguage>; readonly text: string }>();

export function entryTaskId(entry: { readonly output?: string }): string | undefined {
  const output = entry.output ?? "", known = tasks.get(entry);
  if (known?.output === output) return known.id;
  const id = backgroundTaskId(output);
  tasks.set(entry, { output, id });
  return id;
}

export function entryOutput(call: ToolCallPart, entry: ReviewEntry): string {
  const language = getLanguage(), known = outputs.get(entry);
  if (known?.language === language) return known.text;
  const text = userQuestionOutput(call, { output: entry.output ?? "", isError: entry.state === "error" });
  outputs.set(entry, { language, text });
  return text;
}
