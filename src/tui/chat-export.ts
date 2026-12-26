import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { historyEntries, type RpcHistoryEntry } from "../rpc/history.js";
import { resolveFsPath } from "../core/fs-path.js";
import { redactSecrets } from "../core/secrets.js";
import type { Message } from "../core/types.js";
import { renderChatHtml } from "./chat-export-html.js";

export type PlainExportFormat = "markdown" | "json";
export type ChatExportFormat = PlainExportFormat | "html";

export interface ExportableChat {
  readonly id: string;
  readonly name: string | null;
  nodeChain(): readonly { readonly message: Message }[];
}

export interface ChatExportLabels {
  readonly user: string;
  readonly assistant: string;
  readonly tool: string;
  readonly result: string;
  readonly failed: string;
  readonly images: (count: number) => string;
}

export interface ChatExportRequest<Format extends ChatExportFormat = ChatExportFormat> {
  readonly format: Format;
  readonly path?: string;
}

const EXTENSIONS: Readonly<Record<ChatExportFormat, string>> = { markdown: ".md", json: ".json", html: ".html" };
const FORMATS: Readonly<Record<string, PlainExportFormat>> = { md: "markdown", markdown: "markdown", json: "json" };

export function parseChatExportRequest(args: string): ChatExportRequest {
  const explicit = /^html?(?:\s+([\s\S]*))?$/i.exec(args.trim());
  if (!explicit) {
    const request = parseChatExport(args), named = Object.hasOwn(FORMATS, args.trim().split(/\s/, 1)[0]!.toLowerCase());
    return !named && /\.html?$/i.test(request.path ?? "") ? { ...request, format: "html" } : request;
  }
  const { path } = parseChatExport("md " + (explicit[1] ?? ""));
  return { format: "html", ...(path ? { path } : {}) };
}

export function parseChatExport(args: string): ChatExportRequest<PlainExportFormat> {
  const [, word = "", rest = ""] = /^(\S*)\s*([\s\S]*)$/.exec(args.trim()) ?? [];
  const named = Object.hasOwn(FORMATS, word.toLowerCase()) ? FORMATS[word.toLowerCase()] : undefined;
  const path = (named ? rest : args).trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  const format = named ?? (extname(path).toLowerCase() === ".json" ? "json" : "markdown");
  return { format, ...(path ? { path } : {}) };
}

function redactDeep(value: unknown): unknown {
  if (typeof value === "string") return redactSecrets(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactDeep(item)]));
  return value;
}

export type ExportedEntry = Record<string, unknown> & Pick<RpcHistoryEntry, "kind">;

export function chatExportEntries(chat: ExportableChat): readonly ExportedEntry[] {
  const entries = historyEntries(chat.nodeChain().map(node => node.message), Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  return entries.map(entry => {
    const { images, ...rest } = { images: undefined, ...entry };
    return { ...redactDeep(rest) as ExportedEntry, ...(images ? { images: images.length } : {}) };
  });
}

function fenced(text: string, language = ""): string {
  const longest = [...text.matchAll(/`+/g)].reduce((most, match) => Math.max(most, match[0].length), 2);
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}`;
}

function markdownEntry(entry: ExportedEntry, labels: ChatExportLabels): string {
  const images = typeof entry["images"] === "number" ? `\n\n_${labels.images(entry["images"])}_` : "";
  if (entry.kind === "user") return `## ${labels.user}\n\n${String(entry["text"])}${images}`;
  if (entry.kind === "assistant") return `## ${labels.assistant}\n\n${String(entry["text"])}`;
  if (entry.kind === "tool_call") return `### ${labels.tool}: ${String(entry["name"])}\n\n${fenced(JSON.stringify(entry["input"], null, 2), "json")}`;
  return (entry["isError"] ? `**${labels.failed}**\n\n` : "") + fenced(String(entry["output"])) + images;
}

export function renderChatExport(chat: ExportableChat, format: ChatExportFormat, labels: ChatExportLabels, now = new Date(), language = "en"): string {
  const entries = chatExportEntries(chat), title = redactSecrets(chat.name ?? "Talos");
  if (format === "json") return JSON.stringify({ version: 1, id: chat.id, title, exportedAt: now.toISOString(), entries }, null, 2) + "\n";
  if (format === "html") return renderChatHtml(title, entries, labels, language, now);
  return [`# ${title}`, ...entries.map(entry => markdownEntry(entry, labels))].join("\n\n") + "\n";
}

function defaultFileName(chat: ExportableChat, format: ChatExportFormat, now: Date): string {
  const slug = redactSecrets(chat.name ?? "chat").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "") || "chat";
  return `talos-${slug}-${now.toISOString().slice(0, 10)}${EXTENSIONS[format]}`;
}

export function freePath(path: string): string {
  const extension = extname(path), stem = path.slice(0, path.length - extension.length);
  let candidate = path;
  for (let index = 2; existsSync(candidate); index += 1) candidate = `${stem}-${index}${extension}`;
  return candidate;
}

export function saveChatExport(chat: ExportableChat, request: ChatExportRequest, cwd: string, labels: ChatExportLabels, now = new Date(), language = "en"): string {
  const path = request.path ? resolveFsPath(cwd, request.path) : freePath(join(cwd, defaultFileName(chat, request.format, now)));
  const text = renderChatExport(chat, request.format, labels, now, language);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { flag: "wx", mode: 0o600 });
  return path;
}
