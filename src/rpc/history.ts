import type { Message } from "../core/types.js";

export type RpcHistoryEntry =
  | { readonly kind: "user"; readonly text: string }
  | { readonly kind: "assistant"; readonly text: string }
  | { readonly kind: "tool_call"; readonly id: string; readonly name: string; readonly input: Readonly<Record<string, unknown>> }
  | { readonly kind: "tool_result"; readonly callId: string; readonly output: string; readonly isError: boolean };

export interface RpcHistory {
  readonly sessionId: string;
  readonly name: string | null;
  readonly entries: readonly RpcHistoryEntry[];
  readonly truncated: boolean;
}

export const HISTORY_MAX_ENTRIES = 600;
export const HISTORY_MAX_OUTPUT = 4000;

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n...` : text;
}

function visible(message: Message): boolean {
  return !message.isMeta && message.visibility !== "hidden" && !message.notice && message.origin?.kind !== "system";
}

function textOf(message: Message): string {
  return message.content.flatMap((part) => (part.type === "text" && !part.attachment ? [part.text] : [])).join("\n").trim();
}

export function historyEntries(messages: readonly Message[]): RpcHistoryEntry[] {
  const entries: RpcHistoryEntry[] = [];
  for (const message of messages) {
    if (!visible(message)) continue;
    if (message.role === "user") {
      const text = textOf(message);
      if (text) entries.push({ kind: "user", text });
      continue;
    }
    if (message.role === "assistant") {
      for (const part of message.content) {
        if (part.type === "text" && part.text.trim()) entries.push({ kind: "assistant", text: part.text });
        else if (part.type === "tool_call") entries.push({ kind: "tool_call", id: part.id, name: part.name, input: part.input });
      }
      continue;
    }
    if (message.role === "tool") {
      for (const part of message.content) {
        if (part.type === "tool_result") entries.push({ kind: "tool_result", callId: part.callId, output: clip(part.output, HISTORY_MAX_OUTPUT), isError: part.isError });
      }
    }
  }
  return entries;
}

export function historyOf(session: { readonly id: string; readonly name: string | null; history(): readonly Message[] }): RpcHistory {
  const entries = historyEntries(session.history());
  const truncated = entries.length > HISTORY_MAX_ENTRIES;
  return { sessionId: session.id, name: session.name, entries: truncated ? entries.slice(-HISTORY_MAX_ENTRIES) : entries, truncated };
}
