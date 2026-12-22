import { hiddenConversationMessage } from "../core/message-visibility.js";
import { visiblePromptText } from "../core/prompt-origin.js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import type { ImagePart, Message } from "../core/types.js";
import type { LiveImage, LiveMessage } from "./live-protocol.js";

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

const IMAGE_EXT: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const imageDir = (): string => join(tmpdir(), `talos-live-images-${process.getuid?.() ?? "u"}`);

/**
 * A pasted image as a file a client on this machine can show: its own source when that file is still there,
 * else written once (by content hash) under the temp dir. Clients get the path, never the bytes.
 */
export function liveImagePath(part: ImagePart): string | undefined {
  if (part.source && isAbsolute(part.source) && existsSync(part.source)) return part.source;
  const ext = IMAGE_EXT[part.mime.toLowerCase()];
  if (!ext || !part.data) return undefined;
  const file = join(imageDir(), `${createHash("sha1").update(part.data).digest("hex").slice(0, 20)}.${ext}`);
  if (existsSync(file)) return file;
  try {
    mkdirSync(imageDir(), { recursive: true, mode: 0o700 });
    writeFileSync(file, Buffer.from(part.data, "base64"), { mode: 0o600 });
    return file;
  } catch {
    return undefined;
  }
}

function imagesOf(message: Message): LiveImage[] {
  const out: LiveImage[] = [];
  for (const part of message.content) {
    if (part.type !== "image") continue;
    const path = liveImagePath(part);
    if (path) out.push({ name: part.filename ?? basename(path), path });
  }
  return out;
}

export function liveMessage(message: Message): LiveMessage[] {
  if (hiddenConversationMessage(message) || message.role === "system") return [];
  if (message.role === "user") {
    const results = message.content.filter(part => part.type === "tool_result");
    if (results.length && results.length === message.content.length) {
      return results.map(part => ({ role: "tool" as const, text: clip(`${part.isError ? "error: " : ""}${part.output}`, MAX_TOOL) }));
    }
    const text = visiblePromptText(message).trim(), images = imagesOf(message);
    return text || images.length ? [{ role: "user", text: clip(text, MAX_TEXT), ...(images.length ? { images } : {}) }] : [];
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
