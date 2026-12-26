import { modelCapabilities } from "../providers/models-dev.js";
import type { AttachmentPart, Message, ToolResultPart } from "./types.js";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const LIVE_DOCUMENTS = 2;
const LIVE_BYTES = 16 * 1024 * 1024;
const PAGE_TOKENS = 2_000;
const BYTES_PER_PAGE = 60_000;
const DOCUMENT_PROVIDERS: ReadonlySet<string> = new Set(["anthropic", "claude-code", "chatgpt", "openai", "openrouter", "gemini-cli"]);

export interface ToolDocument extends AttachmentPart { readonly kind: "document"; readonly mime: "application/pdf"; readonly pages?: number }

export function acceptsDocuments(model: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const provider = model?.split("/", 1)[0] ?? "";
  if (!model || !DOCUMENT_PROVIDERS.has(provider)) return false;
  const known = modelCapabilities(model, env)?.inputModalities ?? [];
  return known.length ? known.includes("pdf") : provider !== "openrouter";
}

export function normalizedToolDocuments(value: unknown): readonly ToolDocument[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const documents = value.slice(0, 1).flatMap((item): ToolDocument[] => {
    const row = (item && typeof item === "object" ? item : {}) as Partial<ToolDocument>;
    if (row.mime !== "application/pdf" || typeof row.data !== "string" || !row.data || row.data.length * 0.75 > MAX_DOCUMENT_BYTES + 3 || !/^[A-Za-z0-9+/]+={0,2}$/.test(row.data)) return [];
    return [{ type: "attachment", kind: "document", mime: "application/pdf", data: row.data,
      ...(typeof row.filename === "string" ? { filename: row.filename.replace(/[\x00-\x1f/\\]/g, "_").slice(0, 200) } : {}),
      ...(Number.isInteger(row.pages) && row.pages! > 0 ? { pages: row.pages } : {}) }];
  });
  return documents.length ? documents : undefined;
}

export function documentTokens(part: ToolResultPart): number {
  return (part.documents ?? []).reduce((sum, item) => sum + PAGE_TOKENS * (item.pages ?? Math.max(1, Math.ceil(item.data.length * 0.75 / BYTES_PER_PAGE))), 0);
}

export function projectToolDocuments(messages: readonly Message[], accepted: boolean): Message[] {
  const live = new Set<ToolResultPart>();
  let bytes = 0;
  for (const message of accepted ? [...messages].reverse() : []) for (const part of [...message.content].reverse()) {
    if (part.type !== "tool_result" || !part.documents?.length) continue;
    bytes += part.documents.reduce((sum, item) => sum + item.data.length * 0.75, 0);
    if (live.size < LIVE_DOCUMENTS && bytes <= LIVE_BYTES) live.add(part);
  }
  return messages.map(message => {
    if (!message.content.some(part => part.type === "tool_result" && part.documents?.length)) return message;
    const attached = message.content.flatMap(part => part.type === "tool_result" && live.has(part) ? part.documents!.map(({ pages: _pages, ...item }) => item) : []);
    return { ...message, content: [...message.content.map(part => {
      if (part.type !== "tool_result" || !part.documents?.length) return part;
      const { documents: _documents, ...rest } = part;
      return live.has(part) ? rest : { ...rest, output: part.output + (accepted
        ? "\n[PDF non piu' allegato: rileggilo con read_file se ti serve ancora]"
        : "\n[PDF non inviato: il modello attuale non lo accetta. Rileggilo con read_file per averne il testo]") };
    }), ...attached] };
  });
}
