import type { Message } from "../core/types.js";
import { unmarkPasted } from "../core/pasted-text.js";
import { imagesOfResult, type RpcImage } from "./library.js";

export type RpcHistoryEntry =
  | { readonly kind: "user"; readonly text: string; readonly images?: readonly RpcImage[] }
  | { readonly kind: "assistant"; readonly text: string }
  | { readonly kind: "tool_call"; readonly id: string; readonly name: string; readonly input: Readonly<Record<string, unknown>> }
  | { readonly kind: "tool_result"; readonly callId: string; readonly output: string; readonly isError: boolean; readonly images?: readonly RpcImage[] };

export interface RpcHistory {
  readonly sessionId: string;
  readonly name: string | null;
  readonly entries: readonly RpcHistoryEntry[];
  readonly truncated: boolean;
}

export const HISTORY_MAX_ENTRIES = 600;
export const HISTORY_MAX_OUTPUT = 4000;
export const HISTORY_MAX_IMAGES = 24;

function clipHistory(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n...` : text;
}

function visible(message: Message): boolean {
  return !message.isMeta && message.visibility !== "hidden" && !message.notice && message.origin?.kind !== "system";
}

function visibleMessageText(message: Message): string {
  return message.content.flatMap((part) => (part.type === "text" && !part.attachment ? [part.text] : [])).join("\n").trim();
}

export function historyEntries(messages: readonly Message[], maxOutput = HISTORY_MAX_OUTPUT, maxImages = HISTORY_MAX_IMAGES): RpcHistoryEntry[] {
  const entries: RpcHistoryEntry[] = [];
  for (const message of messages) {
    if (!visible(message)) continue;
    if (message.role === "user") {
      const text = unmarkPasted(visibleMessageText(message));
      const images = message.content.flatMap((part) => (part.type === "image" && part.data ? [{ mime: part.mime, data: part.data, ...(part.filename ? { name: part.filename } : {}) }] : []));
      if (text || images.length) entries.push({ kind: "user", text, ...(images.length ? { images } : {}) });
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
        if (part.type !== "tool_result") continue;
        const images = imagesOfResult(part);
        entries.push({ kind: "tool_result", callId: part.callId, output: clipHistory(part.output, maxOutput), isError: part.isError, ...(images.length ? { images } : {}) });
      }
    }
  }
  return keepRecentImages(entries, maxImages);
}

function keepRecentImages(entries: readonly RpcHistoryEntry[], limit: number): RpcHistoryEntry[] {
  let left = limit;
  const kept: RpcHistoryEntry[] = [];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if ((entry.kind !== "user" && entry.kind !== "tool_result") || !entry.images) {
      kept.push(entry);
      continue;
    }
    const images = entry.images.slice(Math.max(0, entry.images.length - left));
    left -= images.length;
    const { images: _dropped, ...rest } = entry;
    kept.push(images.length ? { ...rest, images } : rest);
  }
  return kept.reverse();
}

export function historyOf(session: { readonly id: string; readonly name: string | null; history(): readonly Message[] }): RpcHistory {
  const entries = historyEntries(session.history());
  const truncated = entries.length > HISTORY_MAX_ENTRIES;
  return { sessionId: session.id, name: session.name, entries: truncated ? entries.slice(-HISTORY_MAX_ENTRIES) : entries, truncated };
}
