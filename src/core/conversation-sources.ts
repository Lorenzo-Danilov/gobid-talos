import { existsSync, lstatSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createRequire } from "node:module";
import { parseConversation, readConversationFile, type ImportedConversation, type ImportSource } from "./conversation-import.js";

export interface ConversationCandidate {
  readonly source: ImportSource;
  readonly path: string;
  readonly title: string;
  readonly updatedAt: number;
  readonly composerId?: string;
}
interface Database {
  prepare(sql: string): { all(...args: unknown[]): Record<string, unknown>[]; get(...args: unknown[]): Record<string, unknown> | undefined };
  close(): void;
}
function sqlite(path: string): Database {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string, options: { readOnly: boolean }) => Database };
  return new DatabaseSync(path, { readOnly: true });
}
function parseJsonRecord(value: unknown): Record<string, unknown> {
  try {
    const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value instanceof Uint8Array ? JSON.parse(Buffer.from(value).toString("utf8")) : value;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch { return {}; }
}
function withDatabase<T>(path: string, fn: (db: Database, tables: readonly string[]) => T): T {
  const db = sqlite(path);
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => String(row["name"]));
    return fn(db, tables);
  } finally { db.close(); }
}
export function cursorConversationPage(path: string, offset = 0, limit = 50): { conversations: ConversationCandidate[]; hasMore: boolean; nextOffset?: number } {
  const size = Math.max(1, Math.min(50, Math.floor(limit)));
  return withDatabase(path, (db, tables) => {
    const result: ConversationCandidate[] = [];
    const modern = tables.includes("cursorDiskKV") ? Number(db.prepare("SELECT count(*) AS n FROM cursorDiskKV WHERE key LIKE 'composerData:%'").get()?.["n"] ?? 0) : 0;
    if (offset < modern) {
      const rows = db.prepare(`SELECT key,
        CASE WHEN json_valid(CAST(value AS TEXT)) THEN substr(json_extract(CAST(value AS TEXT), '$.name'), 1, 160) END AS title,
        CASE WHEN json_valid(CAST(value AS TEXT)) THEN json_extract(CAST(value AS TEXT), '$.lastUpdatedAt') END AS updated
        FROM cursorDiskKV WHERE key LIKE 'composerData:%' ORDER BY key LIMIT ? OFFSET ?`).all(size + 1, offset);
      for (const row of rows.slice(0, size)) result.push({ source: "cursor", path,
        composerId: String(row["key"]).slice("composerData:".length),
        title: String(row["title"] || String(row["key"]).slice("composerData:".length)).slice(0, 160),
        updatedAt: Number(row["updated"]) || statSync(path).mtimeMs });
      if (rows.length > size) return { conversations: result, hasMore: true, nextOffset: offset + size };
    }
    if (tables.includes("ItemTable")) {
      const legacyOffset = Math.max(0, offset - modern);
      const remaining = size - result.length;
      const rows = db.prepare(`SELECT substr(json_extract(tab.value, '$.id'), 1, 160) AS id,
        substr(json_extract(tab.value, '$.title'), 1, 160) AS title
        FROM ItemTable AS store, json_each(store.value, '$.tabs') AS tab
        WHERE store.key = ? LIMIT ? OFFSET ?`).all("workbench.panel.aichat.view.aichat.chatdata", remaining + 1, legacyOffset);
      for (const row of rows.slice(0, remaining)) if (row["id"]) result.push({ source: "cursor", path,
        composerId: `legacy:${row["id"]}`, title: String(row["title"] || row["id"]), updatedAt: statSync(path).mtimeMs });
      return { conversations: result, hasMore: rows.length > remaining, nextOffset: offset + size };
    }
    return { conversations: result, hasMore: false };
  });
}
function cursorConversations(path: string): ConversationCandidate[] {
  return withDatabase(path, (db, tables) => {
    const result: ConversationCandidate[] = [];
    if (tables.includes("cursorDiskKV")) {
      for (const row of db.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%' LIMIT 1000").all()) {
        const item = parseJsonRecord(row["value"]);
        const id = String(item["composerId"] ?? String(row["key"]).slice("composerData:".length));
        result.push({ source: "cursor", path, composerId: id, title: String(item["name"] || item["title"] || id),
          updatedAt: Number(item["lastUpdatedAt"] ?? item["createdAt"] ?? statSync(path).mtimeMs) });
      }
    }
    if (tables.includes("ItemTable")) {
      const row = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get("workbench.panel.aichat.view.aichat.chatdata");
      const data = parseJsonRecord(row?.["value"]);
      for (const value of Array.isArray(data["tabs"]) ? data["tabs"] : []) {
        const item = parseJsonRecord(value);
        if (!item["id"]) continue;
        result.push({ source: "cursor", path, composerId: `legacy:${item["id"]}`, title: String(item["title"] || item["id"]), updatedAt: statSync(path).mtimeMs });
      }
    }
    return result;
  });
}
export function readCandidate(candidate: ConversationCandidate): ImportedConversation {
  if (!candidate.composerId) return readConversationFile(candidate.path, candidate.source);
  return withDatabase(candidate.path, (db, tables) => {
    const id = candidate.composerId!;
    let rows: unknown[] = [];
    if (id.startsWith("legacy:") && tables.includes("ItemTable")) {
      const data = parseJsonRecord(db.prepare("SELECT value FROM ItemTable WHERE key = ?").get("workbench.panel.aichat.view.aichat.chatdata")?.["value"]);
      const tab = (Array.isArray(data["tabs"]) ? data["tabs"] : []).map(parseJsonRecord).find(item => item["id"] === id.slice(7));
      rows = Array.isArray(tab?.["bubbles"]) ? tab["bubbles"] : [];
    } else if (tables.includes("cursorDiskKV")) {
      const composer = parseJsonRecord(db.prepare("SELECT value FROM cursorDiskKV WHERE key = ?").get(`composerData:${id}`)?.["value"]);
      rows = Array.isArray(composer["conversation"]) ? composer["conversation"] : [];
      if (!rows.length) {
        const headers = composer["fullConversationHeadersOnly"];
        if (Array.isArray(headers)) {
          rows = headers.map(parseJsonRecord).map(header => db.prepare("SELECT value FROM cursorDiskKV WHERE key = ?").get(`bubbleId:${id}:${String(header["bubbleId"] ?? header["id"])}`)?.["value"]).filter(Boolean).map(parseJsonRecord);
        } else {
          rows = db.prepare("SELECT value FROM cursorDiskKV WHERE substr(key, 1, ?) = ? LIMIT 20000").all(`bubbleId:${id}:`.length, `bubbleId:${id}:`).map(row => parseJsonRecord(row["value"]));
          rows.sort((a, b) => Number(parseJsonRecord(a)["createdAt"] ?? 0) - Number(parseJsonRecord(b)["createdAt"] ?? 0));
        }
      }
    }
    return parseConversation(JSON.stringify({ title: candidate.title, messages: rows }), "cursor", ".json");
  });
}

export function conversationRoots(source: ImportSource, env: NodeJS.ProcessEnv = process.env): readonly string[] {
  const home = env["HOME"] || homedir();
  const homes = [home];
  if (env["WSL_DISTRO_NAME"] || env["WSL_INTEROP"]) {
    try {
      for (const user of readdirSync("/mnt/c/Users", { withFileTypes: true }))
        if (user.isDirectory() && !["Public", "Default", "Default User", "All Users"].includes(user.name)) homes.push(join("/mnt/c/Users", user.name));
    } catch { }
  }
  const roots: string[] = [];
  for (const base of homes) {
    if (source === "codex") roots.push(join(base, ".codex/sessions"), join(base, ".codex/archived_sessions"));
    if (source === "claude") roots.push(join(base, ".claude/projects"));
    if (source === "antigravity") roots.push(join(base, ".gemini/antigravity/conversations"), join(base, ".gemini/antigravity-cli"));
    if (source === "cursor") roots.push(join(base, ".cursor/chats"));
    if (source === "cursor" || source === "antigravity") {
      const app = source === "cursor" ? "Cursor" : "Antigravity";
      roots.push(join(base, ".config", app, "User/workspaceStorage"), join(base, ".config", app, "User/globalStorage"),
        join(base, "AppData/Roaming", app, "User/workspaceStorage"), join(base, "AppData/Roaming", app, "User/globalStorage"),
        join(base, "Library/Application Support", app, "User/workspaceStorage"), join(base, "Library/Application Support", app, "User/globalStorage"));
    }
  }
  if (source === "codex" && env["CODEX_HOME"]) roots.unshift(join(env["CODEX_HOME"], "sessions"));
  if (source === "claude" && env["CLAUDE_CONFIG_DIR"]) roots.unshift(join(env["CLAUDE_CONFIG_DIR"], "projects"));
  return [...new Set(roots)];
}
export interface DiscoveredConversations { readonly conversations: readonly ConversationCandidate[]; readonly binary: number; readonly unreadable: number }
export function discoverConversations(source: ImportSource, roots = conversationRoots(source)): DiscoveredConversations {
  const files: { path: string; at: number }[] = [];
  let visited = 0, binary = 0, unreadable = 0;
  const walk = (path: string, depth: number): void => {
    if (depth > 8 || visited++ > 12_000) return;
    try {
      const info = lstatSync(path);
      if (info.isSymbolicLink()) return;
      if (info.isDirectory()) {
        if (["node_modules", "artifacts", "browser_recordings", "brain", "subagents", "tool-results"].includes(basename(path))) return;
        for (const name of readdirSync(path).sort().reverse()) walk(join(path, name), depth + 1);
      } else if (info.isFile()) {
        if (path.endsWith(".pb")) { binary++; return; }
        const native = source === "codex" ? /(?:rollout-.*\.jsonl|.*\.jsonl)$/ : source === "claude" ? /\.jsonl$/ : /\.(?:jsonl?|md|markdown)$/;
        if ((source === "cursor" && basename(path) === "state.vscdb") || native.test(path)) files.push({ path, at: info.mtimeMs });
      }
    } catch { unreadable++; }
  };
  for (const root of roots) if (existsSync(root)) walk(root, 0);
  const candidates: ConversationCandidate[] = [];
  for (const file of files.sort((a, b) => b.at - a.at).slice(0, 100)) {
    try {
      if (source === "cursor" && file.path.endsWith(".vscdb")) candidates.push(...cursorConversations(file.path));
      else {
        const conversation = readConversationFile(file.path, source);
        candidates.push({ source, path: file.path, title: conversation.title, updatedAt: file.at });
      }
    } catch { unreadable++; }
  }
  return { conversations: candidates.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 200), binary, unreadable };
}
