import { open, opendir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { conversationRoots, cursorConversationPage, type ConversationCandidate } from "./conversation-sources.js";
import type { ImportSource } from "./conversation-import.js";
import { cleanConversationTitle, humanConversationTitle, conversationTitleMetadata } from "./conversation-title.js";

export const IMPORT_BATCH_SIZE = 50;
const PREVIEW_BYTES = 128 * 1024;
interface FileEntry { readonly path: string; readonly at: number }
export interface ConversationCursor { readonly file: number; readonly item: number }
export interface ConversationPage {
  readonly conversations: readonly ConversationCandidate[];
  readonly next?: ConversationCursor;
  readonly inspected: number;
}
interface Preview { readonly head: string; readonly tail: string; readonly complete: boolean }
async function preview(path: string): Promise<Preview> {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const head = Buffer.alloc(Math.min(PREVIEW_BYTES, size));
    await file.read(head, 0, head.length, 0);
    if (size <= PREVIEW_BYTES) return { head: head.toString("utf8"), tail: "", complete: true };
    const start = Math.max(head.length, size - PREVIEW_BYTES);
    const tail = Buffer.alloc(size - start);
    await file.read(tail, 0, tail.length, start);
    return { head: head.toString("utf8"), tail: tail.toString("utf8").replace(/^[^\n]*\n?/, ""), complete: false };
  } finally { await file.close(); }
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
function visibleText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.flatMap(part => { const row = record(part); return typeof row["text"] === "string" && (!row["type"] || ["text", "input_text", "output_text"].includes(String(row["type"]))) ? [row["text"]] : []; }).join(" ");
}
function rowPrompt(row: Record<string, unknown>): string {
  let item = row;
  if (row["isSidechain"] === true) return "";
  if (row["type"] === "response_item") item = record(row["payload"]);
  else if (row["message"] && typeof row["message"] === "object") item = record(row["message"]);
  else if (row["type"] === "event_msg") {
    const payload = record(row["payload"]);
    if (payload["type"] === "user_message") return humanConversationTitle(payload["message"]);
  }
  const role = item["role"] ?? item["type"];
  if (!["user", "human", 1].includes(role as string | number)) return "";
  return humanConversationTitle(visibleText(item["content"] ?? item["parts"] ?? item["text"] ?? item["message"]));
}
async function fileMetadata(path: string, source: ImportSource): Promise<{ title: string; priority: number }> {
  const data = await preview(path);
  const fallback = basename(path).replace(/\.(?:jsonl?|md|markdown)$/i, "");
  let title = "", priority = -1, prompt = "";
  if (/\.(?:md|markdown)$/i.test(path)) {
    const named = /^#\s+(.+)$/m.exec(data.head)?.[1];
    title = named && !/^(user|assistant|human|model|conversation|chat)(?:\s|$)/i.test(named) ? cleanConversationTitle(named) : "";
  } else if (path.endsWith(".json") && data.complete) {
    const parsed: unknown = JSON.parse(data.head);
    const root = record(parsed);
    const items = root["messages"] ?? root["conversation"] ?? root["steps"] ?? root["chat"];
    if (!Array.isArray(parsed) && !Array.isArray(items)) throw new Error("Not a conversation export");
    title = cleanConversationTitle(root["title"] ?? root["name"]);
    for (const item of Array.isArray(parsed) ? parsed : items as unknown[]) { prompt = rowPrompt(record(item)); if (prompt) break; }
  } else {
    for (const line of (data.head + "\n" + data.tail).split("\n")) {
      let row: Record<string, unknown>;
      try { row = record(JSON.parse(line)); } catch { continue; }
      const metadata = conversationTitleMetadata(row);
      if (metadata && metadata.priority >= priority) { title = metadata.title; priority = metadata.priority; }
      if (!prompt) prompt = rowPrompt(row);
      if (source === "codex" && row["type"] === "session_meta") {
        const meta = record(row["payload"]);
        const name = cleanConversationTitle(meta["title"] ?? meta["name"]);
        if (name && priority < 1) { title = name; priority = 1; }
      }
    }
  }
  return { title: title || prompt || fallback, priority: title ? priority : -1 };
}

export class ConversationCatalog {
  private readonly indexes = new Map<string, Promise<ReadonlyMap<string, { title: string; priority: number }>>>();
  private constructor(readonly source: ImportSource, private readonly files: readonly FileEntry[], readonly binary: number, readonly unreadable: number) {}
  static async create(source: ImportSource, roots: readonly string[] = conversationRoots(source), options: { signal?: AbortSignal } = {}): Promise<ConversationCatalog> {
    const files: FileEntry[] = [];
    let visited = 0, binary = 0, unreadable = 0;
    const seen = new Set<string>();
    const walk = async (path: string, depth: number): Promise<void> => {
      options.signal?.throwIfAborted();
      if (depth > 8 || visited >= 20_000 || seen.has(path)) return;
      seen.add(path);
      try {
        const dir = await opendir(path);
        for await (const entry of dir) {
          options.signal?.throwIfAborted();
          if (++visited > 20_000) break;
          const child = join(path, entry.name);
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) {
            if (!["node_modules", "artifacts", "browser_recordings", "brain", "subagents", "tool-results"].includes(entry.name)) await walk(child, depth + 1);
          } else if (entry.isFile()) {
            if (entry.name.endsWith(".pb")) { binary++; continue; }
            const supported = source === "claude" || source === "codex" ? /\.jsonl$/i.test(entry.name) : /\.(?:jsonl?|md|markdown)$/i.test(entry.name);
            if (supported || source === "cursor" && entry.name === "state.vscdb") {
              try { files.push({ path: child, at: (await stat(child)).mtimeMs }); } catch { unreadable++; }
            }
          }
        }
      } catch (error) { if (options.signal?.aborted) throw error; if ((error as NodeJS.ErrnoException).code !== "ENOENT") unreadable++; }
    };
    for (const root of roots) await walk(root, 0);
    return new ConversationCatalog(source, files.sort((a, b) => b.at - a.at || a.path.localeCompare(b.path)), binary, unreadable);
  }
  private async indexTitle(path: string): Promise<{ title: string; priority: number } | undefined> {
    const codex = this.source === "codex" ? /^(.*)[\\/]sessions[\\/]/.exec(path) : null;
    const indexPath = codex ? join(codex[1]!, "session_index.jsonl") : this.source === "claude" ? join(dirname(path), "sessions-index.json") : undefined;
    if (!indexPath) return;
    let cached = this.indexes.get(indexPath);
    if (!cached) {
      cached = (async () => {
        const entries = new Map<string, { title: string; priority: number }>();
        try {
          const data = await preview(indexPath);
          const raw: unknown[] = indexPath.endsWith(".jsonl") ? (data.head + "\n" + data.tail).split("\n").flatMap(line => { try { return [JSON.parse(line) as unknown]; } catch { return []; } })
            : data.complete ? record(JSON.parse(data.head))["entries"] as unknown[] : [];
          for (const value of Array.isArray(raw) ? raw : []) {
            const row = record(value);
            const id = row["sessionId"] ?? row["id"];
            const title = cleanConversationTitle(row["customTitle"] ?? row["thread_name"] ?? row["summary"]) || humanConversationTitle(row["firstPrompt"]);
            if (typeof id === "string" && title) entries.set(id, { title, priority: row["customTitle"] ? 4 : codex ? 5 : 1 });
          }
        } catch { }
        return entries;
      })();
      if (this.indexes.size >= 32) this.indexes.delete(this.indexes.keys().next().value!);
      this.indexes.set(indexPath, cached);
    }
    const index = await cached;
    const name = basename(path, ".jsonl");
    return index.get(name) ?? index.get(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.exec(name)?.[0] ?? "");
  }
  async page(cursor: ConversationCursor = { file: 0, item: 0 }, limit = IMPORT_BATCH_SIZE, options: { signal?: AbortSignal } = {}): Promise<ConversationPage> {
    const size = Math.max(1, Math.min(IMPORT_BATCH_SIZE, Math.floor(limit)));
    const conversations: ConversationCandidate[] = [];
    let file = Math.max(0, Math.floor(cursor.file)), item = Math.max(0, Math.floor(cursor.item)), inspected = 0;
    while (file < this.files.length && conversations.length < size) {
      options.signal?.throwIfAborted();
      const entry = this.files[file]!;
      inspected++;
      try {
        if (this.source === "cursor" && entry.path.endsWith(".vscdb")) {
          const result = cursorConversationPage(entry.path, item, Math.min(10, size - conversations.length));
          conversations.push(...result.conversations);
          if (result.hasMore) {
            item = result.nextOffset ?? item + result.conversations.length;
            if (conversations.length >= size) return { conversations, inspected, next: { file, item } };
            await new Promise<void>(resolve => setImmediate(resolve));
            continue;
          }
        } else {
          const meta = await fileMetadata(entry.path, this.source);
          const indexed = await this.indexTitle(entry.path);
          conversations.push({ source: this.source, path: entry.path,
            title: indexed && indexed.priority > meta.priority ? indexed.title : meta.title, updatedAt: entry.at });
        }
      } catch (error) { if (options.signal?.aborted) throw error; }
      file++; item = 0;
    }
    return { conversations, inspected, ...(file < this.files.length ? { next: { file, item } } : {}) };
  }
}
