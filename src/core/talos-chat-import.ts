import { readFileSync, statSync } from "node:fs";
import type { ImportedConversation } from "./conversation-import.js";
import type { Message } from "./types.js";
import { cleanConversationTitle } from "./conversation-title.js";
import { recordOrEmpty } from "./values.js";

const MAX_MESSAGES = 20_000;

export function isTalosChatExport(value: unknown): boolean {
  const root = recordOrEmpty(value);
  return root["version"] === 1 && typeof root["exportedAt"] === "string" && Array.isArray(root["entries"]);
}

export function savedTalosChat(path: string): boolean {
  try {
    const info = statSync(path);
    return info.isFile() && info.size <= 64 * 1024 * 1024 && isTalosChatExport(JSON.parse(readFileSync(path, "utf8")));
  } catch { return false; }
}

function entryMessage(value: unknown): Message | undefined {
  const entry = recordOrEmpty(value), text = entry["text"];
  if ((entry["kind"] !== "user" && entry["kind"] !== "assistant") || typeof text !== "string" || !text.trim()) return undefined;
  return { role: entry["kind"], content: [{ type: "text", text }] };
}

function joinAnswers(messages: readonly Message[]): readonly Message[] {
  const joined: Message[] = [];
  for (const message of messages) {
    const last = joined.at(-1);
    if (last?.role === "assistant" && message.role === "assistant") joined[joined.length - 1] = { ...last, content: [...last.content, ...message.content] };
    else joined.push(message);
  }
  return joined;
}

export function parseTalosChat(raw: string): ImportedConversation {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("The file is not valid JSON."); }
  if (!isTalosChatExport(value)) throw new Error("This is not a chat saved with /export json.");
  const root = recordOrEmpty(value), entries = root["entries"] as readonly unknown[];
  if (entries.length > MAX_MESSAGES) throw new Error("Conversation exceeds 20,000 messages.");
  const messages = entries.flatMap(entry => entryMessage(entry) ?? []);
  if (!messages.length) throw new Error("No readable User/Assistant messages found.");
  const title = cleanConversationTitle(typeof root["title"] === "string" ? root["title"].replace(/^(?:\[Talos\]\s*)+/, "") : undefined);
  const images = entries.filter(entry => recordOrEmpty(entry)["kind"] === "user" && Number(recordOrEmpty(entry)["images"]) > 0).length;
  return { title: title || "Talos", messages: joinAnswers(messages), omitted: entries.length - messages.length + images };
}
