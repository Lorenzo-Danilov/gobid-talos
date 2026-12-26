import { cleanConversationTitle, humanConversationTitle, conversationTitleMetadata } from "./conversation-title.js";
import { readFileSync, statSync, mkdtempSync, renameSync, rmSync, mkdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { Session, sessionFilePath } from "./session.js";
import { conversationJsonLines } from "./conversation-json-lines.js";
import type { Message } from "./types.js";
import { recordOrEmpty } from "./values.js";
import { parseTalosChat } from "./talos-chat-import.js";

export const IMPORT_SOURCES = { codex: "Codex", antigravity: "Antigravity", cursor: "Cursor", claude: "Claude Code", talos: "Talos" } as const;
export type ImportSource = keyof typeof IMPORT_SOURCES;
export interface ImportedConversation {
  readonly title: string;
  readonly messages: readonly Message[];
  readonly omitted: number;
}

function contentPartsText(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(part => {
    const row = recordOrEmpty(part);
    return (row["type"] === undefined || ["text", "input_text", "output_text"].includes(String(row["type"]))) ? contentPartsText(row["text"]) : "";
  }).filter(Boolean).join("\n");
  const row = recordOrEmpty(v);
  return typeof row["text"] === "string" ? row["text"] : "";
}
const textMessage = (role: "user" | "assistant", body: string): Message => ({ role, content: [{ type: "text", text: body }] });
function titleFrom(messages: readonly Message[], title?: unknown): string {
  const supplied = cleanConversationTitle(title);
  for (const message of messages) {
    if (message.role !== "user") continue;
    const first = humanConversationTitle(contentPartsText(message.content));
    if (first) return supplied || first;
  }
  return supplied || "Imported conversation";
}
function markdownMessages(raw: string): Message[] {
  const messages: Message[] = [];
  let role: "user" | "assistant" | undefined;
  let body: string[] = [];
  let fence: string | undefined;
  const flush = () => { if (role && body.join("\n").trim()) messages.push(textMessage(role, body.join("\n").trim())); body = []; };
  for (const line of raw.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) { if (!fence) fence = marker[0]; else if (marker[0] === fence) fence = undefined; }
    const heading = !fence && /^(?:#{1,6}\s+|\*\*)(User|Human|You|Assistant|Claude|Gemini|Model)(?:\*\*)?\s*:?(?:\s*\([^)]*\))?\s*$/i.exec(line.trim());
    if (heading) { flush(); role = /^(user|human|you)$/i.test(heading[1]!) ? "user" : "assistant"; }
    else if (role) body.push(line);
  }
  flush();
  return messages;
}

export function parseConversation(raw: string, source: ImportSource, format: string): ImportedConversation {
  if (source === "talos") return parseTalosChat(raw);
  let messages: Message[] = [];
  let title: unknown;
  let omitted = 0;
  if ([".md", ".markdown", ".txt"].includes(format.toLowerCase())) messages = markdownMessages(raw);
  else {
    let rows: unknown[];
    if (format.toLowerCase() === ".jsonl") {
      rows = raw.split(/\r?\n/).filter(s => s.trim()).map((line, index) => {
        try { return JSON.parse(line) as unknown; } catch { throw new Error(`Invalid JSON at line ${index + 1}`); }
      });
    } else {
      let json: unknown;
      try { json = JSON.parse(raw); } catch { throw new Error("Expected a JSON/JSONL transcript or a Markdown export with User/Assistant headings."); }
      const root = recordOrEmpty(json);
      title = root["title"] ?? root["name"];
      const container = root["messages"] ?? root["conversation"] ?? root["steps"] ?? root["chat"];
      rows = Array.isArray(json) ? json : Array.isArray(container) ? container : [json];
    }
    const codexResponses = rows.some(value => recordOrEmpty(value)["type"] === "response_item");
    const chain = new Set<string>();
    if (source === "claude" && rows.some(value => Object.hasOwn(recordOrEmpty(value), "parentUuid"))) {
      const indexed = new Map(rows.map(recordOrEmpty).filter(row => typeof row["uuid"] === "string").map(row => [String(row["uuid"]), row]));
      const leaf = [...rows].reverse().map(recordOrEmpty).find(row => row["isSidechain"] !== true
        && ["user", "assistant"].includes(String(row["type"])) && typeof row["uuid"] === "string");
      let cursor = leaf;
      while (cursor && typeof cursor["uuid"] === "string" && !chain.has(String(cursor["uuid"]))) {
        chain.add(String(cursor["uuid"])); cursor = indexed.get(String(cursor["parentUuid"]));
      }
    }
    return importRows(rows, source, title, codexResponses, chain);
  }
  if (!messages.length) throw new Error("No readable User/Assistant messages found. Export this conversation as JSON or Markdown; binary/encrypted archives are not supported.");
  return { title: titleFrom(messages, title), messages, omitted };
}

function importRows(rows: Iterable<unknown>, source: ImportSource, title: unknown,
  codexResponses: boolean, chain = new Set<string>()): ImportedConversation {
  const messages: Message[] = [];
  let omitted = 0;
  let retainedBytes = 0;
  let titlePriority = title ? 5 : 0;
  const seen = new Set<string>();
  for (const value of rows) {
    const row = recordOrEmpty(value);
    const metadata = conversationTitleMetadata(row);
    if (metadata && metadata.priority >= titlePriority) { title = metadata.title; titlePriority = metadata.priority; }
    if (chain.size && typeof row["uuid"] === "string" && !chain.has(row["uuid"])) continue;
    if (row["isSidechain"] === true) { omitted++; continue; }
    if (source === "claude" && typeof row["type"] === "string" && !["user", "assistant"].includes(row["type"])) continue;
    let item = row;
    if (source === "codex" && row["type"] === "response_item") item = recordOrEmpty(row["payload"]);
    else if (source === "codex" && row["type"] === "event_msg") {
      if (codexResponses) continue;
      const event = recordOrEmpty(row["payload"]);
      if (event["type"] === "user_message") item = { role: "user", content: event["message"] };
      else if (event["type"] === "agent_message") item = { role: "assistant", content: event["message"] };
      else continue;
    } else if (row["message"] && typeof row["message"] === "object") item = recordOrEmpty(row["message"]);
    let role = String(item["role"] ?? item["author"] ?? "").toLowerCase();
    if (!role && source === "antigravity" && ["user", "assistant", "gemini", "model"].includes(String(item["type"]))) role = String(item["type"]);
    if (!role && source === "cursor" && ["user", "assistant", "human", "ai"].includes(String(item["type"]))) role = String(item["type"]);
    if (!role && source === "cursor" && (item["type"] === 1 || item["type"] === 2)) role = item["type"] === 1 ? "user" : "assistant";
    if (!role && source === "antigravity") {
      if (row["userInput"]) { item = recordOrEmpty(row["userInput"]); role = "user"; }
      else if (row["plannerResponse"]) { item = recordOrEmpty(row["plannerResponse"]); role = "assistant"; }
    }
    if (["human", "you"].includes(role)) role = "user";
    if (["model", "gemini", "claude", "ai", "bot"].includes(role)) role = "assistant";
    if (role !== "user" && role !== "assistant") continue;
    const body = contentPartsText(item["content"] ?? item["parts"] ?? item["text"] ?? item["message"] ?? item["response"] ?? item["userResponse"] ?? item["items"]);
    if (!body.trim()) { omitted++; continue; }
    const id = row["uuid"] ?? item["id"];
    const identity = typeof id === "string" ? `${role}:${id}:${body}` : undefined;
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    retainedBytes += Buffer.byteLength(body);
    if (retainedBytes > 128 * 1024 * 1024) throw new Error("Readable conversation text exceeds 128 MiB.");
    messages.push(textMessage(role, body));
    if (messages.length > 20_000) throw new Error("Conversation exceeds 20,000 messages.");
  }
  if (!messages.length) throw new Error("No readable User/Assistant messages found.");
  return { title: titleFrom(messages, title), messages, omitted };
}

export function readConversationFile(path: string, source: ImportSource): ImportedConversation {
  const info = statSync(path);
  if (!info.isFile()) throw new Error("Select a conversation file, not a directory.");
  if (source === "codex" && extname(path).toLowerCase() === ".jsonl") {
    let responses = false;
    for (const value of conversationJsonLines(path, info.size)) {
      if (recordOrEmpty(value)["type"] === "response_item") responses = true;
    }
    return importRows(conversationJsonLines(path, info.size), source, undefined, responses);
  }
  if (info.size > 64 * 1024 * 1024) throw new Error("Conversation file exceeds 64 MiB. Large Codex transcripts must use JSONL.");
  const extension = extname(path).toLowerCase();
  if (![".json", ".jsonl", ".md", ".markdown", ".txt"].includes(extension)) throw new Error("Use a JSON, JSONL or Markdown conversation export.");
  return parseConversation(readFileSync(path, "utf8"), source, extension);
}

export function saveImportedConversation(directory: string, source: ImportSource, conversation: ImportedConversation): Session {
  if (!conversation.messages.length) throw new Error("Cannot import an empty conversation.");
  mkdirSync(directory, { recursive: true });
  const staging = mkdtempSync(join(resolve(directory), ".import-"));
  let imported: Session;
  try {
    imported = Session.create(staging);
    imported.setName(`[${IMPORT_SOURCES[source]}] ${conversation.title}`);
    for (const msg of conversation.messages) imported.append(msg);
    renameSync(sessionFilePath(staging, imported.id), sessionFilePath(directory, imported.id));
  } finally { rmSync(staging, { recursive: true, force: true }); }
  return Session.load(directory, imported.id);
}
