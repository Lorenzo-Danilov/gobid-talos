import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import type { Message, ToolResultPart } from "../core/types.js";

export type RpcLibraryKind = "image" | "script" | "text" | "file";

export interface RpcImage {
  readonly mime: string;
  readonly data: string;
  readonly name?: string;
}

export interface RpcLibraryItem {
  readonly id: string;
  readonly kind: RpcLibraryKind;
  readonly source: "scratchpad" | "chat";
  readonly name: string;
  readonly path?: string;
  readonly size: number;
  readonly at?: number;
  readonly tool?: string;
  readonly mime?: string;
  readonly data?: string;
  readonly preview?: string;
  readonly truncated?: boolean;
  readonly language?: string;
}

export interface RpcLibrary {
  readonly scratchpad: string | null;
  readonly items: readonly RpcLibraryItem[];
  readonly omitted: number;
}

export const LIBRARY_MAX_FILES = 80;
export const LIBRARY_MAX_CHAT_IMAGES = 40;
export const LIBRARY_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const LIBRARY_PREVIEW_CHARS = 6000;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_DEPTH = 4;

const IMAGE_MIME: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".svg": "image/svg+xml" };
const SCRIPT_LANGUAGE: Readonly<Record<string, string>> = {
  ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".ts": "typescript", ".tsx": "typescript", ".jsx": "javascript",
  ".py": "python", ".sh": "bash", ".bash": "bash", ".ps1": "powershell", ".bat": "bat", ".cmd": "bat", ".rb": "ruby", ".go": "go",
  ".rs": "rust", ".php": "php", ".sql": "sql", ".pl": "perl", ".lua": "lua", ".java": "java", ".cs": "csharp", ".kt": "kotlin", ".swift": "swift",
};
const TEXT_LANGUAGE: Readonly<Record<string, string>> = {
  ".md": "markdown", ".txt": "", ".json": "json", ".csv": "", ".tsv": "", ".html": "html", ".htm": "html", ".css": "css", ".xml": "xml",
  ".yaml": "yaml", ".yml": "yaml", ".toml": "toml", ".ini": "ini", ".log": "", ".env": "", ".diff": "diff", ".patch": "diff",
};

function libraryKind(name: string): RpcLibraryKind {
  const ext = extname(name).toLowerCase();
  if (IMAGE_MIME[ext]) return "image";
  if (ext in SCRIPT_LANGUAGE) return "script";
  if (ext in TEXT_LANGUAGE) return "text";
  return "file";
}

function languageOf(name: string): string | undefined {
  const ext = extname(name).toLowerCase();
  return SCRIPT_LANGUAGE[ext] ?? (TEXT_LANGUAGE[ext] || undefined);
}

function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 4096).includes(0);
}

function listFiles(root: string): { files: { path: string; size: number; at: number }[]; omitted: number } {
  const files: { path: string; size: number; at: number }[] = [];
  let seen = 0;
  const walk = (directory: string, depth: number): void => {
    let names: string[];
    try {
      names = readdirSync(directory);
    } catch {
      return;
    }
    for (const name of names) {
      if (seen > 2000) return;
      seen += 1;
      const path = join(directory, name);
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (depth < MAX_DEPTH && !name.startsWith(".") && name !== "node_modules") walk(path, depth + 1);
      } else if (stat.isFile()) {
        files.push({ path, size: stat.size, at: stat.mtimeMs });
      }
    }
  };
  walk(root, 0);
  files.sort((a, b) => b.at - a.at);
  return { files: files.slice(0, LIBRARY_MAX_FILES), omitted: Math.max(0, files.length - LIBRARY_MAX_FILES) };
}

function scratchpadItem(root: string, file: { path: string; size: number; at: number }): RpcLibraryItem {
  const name = relative(root, file.path).split(sep).join("/");
  const kind = libraryKind(name);
  const base = { id: `file:${name}`, source: "scratchpad" as const, name, path: file.path, size: file.size, at: file.at };
  if (kind === "image") {
    if (file.size > LIBRARY_MAX_IMAGE_BYTES) return { ...base, kind: "file", mime: IMAGE_MIME[extname(name).toLowerCase()] };
    try {
      return { ...base, kind, mime: IMAGE_MIME[extname(name).toLowerCase()]!, data: readFileSync(file.path).toString("base64") };
    } catch {
      return { ...base, kind: "file" };
    }
  }
  if (file.size > MAX_TEXT_BYTES) return { ...base, kind: kind === "file" ? "file" : kind, truncated: true };
  try {
    const buffer = readFileSync(file.path);
    if (looksBinary(buffer)) return { ...base, kind: "file" };
    const text = buffer.toString("utf8");
    const language = languageOf(name);
    return {
      ...base,
      kind: kind === "file" ? "text" : kind,
      preview: text.slice(0, LIBRARY_PREVIEW_CHARS),
      ...(text.length > LIBRARY_PREVIEW_CHARS ? { truncated: true } : {}),
      ...(language ? { language } : {}),
    };
  } catch {
    return { ...base, kind: "file" };
  }
}

export function imagesOfResult(result: Pick<ToolResultPart, "media" | "content">): RpcImage[] {
  const images: RpcImage[] = [];
  for (const part of result.media ?? []) {
    if (part.type === "image" && part.data) images.push({ mime: part.mime, data: part.data, ...(part.filename ? { name: part.filename } : {}) });
  }
  for (const block of result.content ?? []) {
    if (block.type === "image" && block.data && !images.some((image) => image.data === block.data)) images.push({ mime: block.mimeType, data: block.data });
  }
  return images.filter((image) => /^image\//.test(image.mime) && image.data.length <= LIBRARY_MAX_IMAGE_BYTES * 1.4);
}

function extensionFor(mime: string): string {
  const ext = Object.entries(IMAGE_MIME).find(([, value]) => value === mime)?.[0];
  return ext === ".jpeg" ? ".jpg" : ext ?? ".png";
}

export function chatImages(messages: readonly Message[]): RpcLibraryItem[] {
  const tools = new Map<string, string>();
  const items: RpcLibraryItem[] = [];
  messages.forEach((message, index) => {
    for (const part of message.content) {
      if (part.type === "tool_call") tools.set(part.id, part.name);
      const found: { images: RpcImage[]; tool?: string } | null = part.type === "tool_result"
        ? { images: imagesOfResult(part), ...(tools.get(part.callId) ? { tool: tools.get(part.callId)! } : {}) }
        : part.type === "image" && message.role === "user" ? { images: [{ mime: part.mime, data: part.data, ...(part.filename ? { name: part.filename } : {}) }] } : null;
      if (!found) continue;
      found.images.forEach((image, position) => {
        const label = image.name ?? `${found.tool ?? "immagine"}-${items.length + 1}${extensionFor(image.mime)}`;
        items.push({
          id: `chat:${index}:${items.length}:${position}`,
          kind: "image",
          source: "chat",
          name: label,
          size: Math.floor(image.data.length * 0.75),
          mime: image.mime,
          data: image.data,
          ...(found.tool ? { tool: found.tool } : {}),
        });
      });
    }
  });
  return items.slice(-LIBRARY_MAX_CHAT_IMAGES).reverse();
}

export function libraryOf(scratchpad: string | null, messages: readonly Message[]): RpcLibrary {
  const listed = scratchpad ? listFiles(scratchpad) : { files: [], omitted: 0 };
  const files = scratchpad ? listed.files.map((file) => scratchpadItem(scratchpad, file)) : [];
  return { scratchpad, items: [...files, ...chatImages(messages)], omitted: listed.omitted };
}
