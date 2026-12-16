import { hiddenConversationMessage } from "../core/message-visibility.js";
import { visiblePromptText } from "../core/prompt-origin.js";
import type { Message } from "../core/types.js";
import type { LiveMessage } from "./live-protocol.js";

const MAX_TEXT = 8000;
const MAX_TOOL = 300;

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function toolText(name: string, input: Readonly<Record<string, unknown>>): string {
  let args = "";
  try { args = JSON.stringify(input); } catch { }
  return clip(`${name} ${args}`.trim(), MAX_TOOL);
}

export function liveMessage(message: Message): LiveMessage[] {
  if (hiddenConversationMessage(message) || message.role === "system") return [];
  if (message.role === "user") {
    const results = message.content.filter(part => part.type === "tool_result");
    if (results.length && results.length === message.content.length) {
      return results.map(part => ({ role: "tool" as const, text: clip(`${part.isError ? "error: " : ""}${part.output}`, MAX_TOOL) }));
    }
    const text = visiblePromptText(message).trim();
    return text ? [{ role: "user", text: clip(text, MAX_TEXT) }] : [];
  }
  const out: LiveMessage[] = [];
  const text = message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n").trim();
  if (text) out.push({ role: "assistant", text: clip(text, MAX_TEXT) });
  for (const part of message.content) if (part.type === "tool_call") out.push({ role: "tool", text: toolText(part.name, part.input) });
  for (const part of message.content) if (part.type === "tool_result") out.push({ role: "tool", text: clip(part.output, MAX_TOOL) });
  return out;
}

export function liveMessages(messages: readonly Message[], limit: number): readonly LiveMessage[] {
  const all = messages.flatMap(liveMessage);
  const count = Math.max(1, Math.min(200, Math.floor(limit) || 20));
  return all.slice(-count);
}

export function lastReply(messages: readonly LiveMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.role === "assistant") return message.text;
    if (message.role === "user") return "";
  }
  return "";
}
