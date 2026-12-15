import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { ContentPart, ImagePart, TextPart } from "./types.js";

export interface RefResolver {
  resolvePath(id: string): string | undefined;
  expand?(text: string): string;
}

export type BytesReader = (path: string) => Promise<Uint8Array>;

const defaultReader: BytesReader = async (path) => readFile(path);

const REF_RE = /img\s*#\s*\d+/gi;

export function normalizeRef(raw: string): string {
  const n = raw.replace(/[^\d]/g, "");
  return `img #${n}`;
}

export function extractRefs(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(REF_RE)) {
    const label = normalizeRef(m[0]);
    if (!seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export function mimeFromPath(path: string): string {
  return MIME_BY_EXT[extname(path).toLowerCase()] ?? "image/png";
}

export interface BuiltPrompt {
  readonly parts: readonly ContentPart[];
  readonly attached: readonly string[];
  readonly missing: readonly string[];
  readonly unreadable: readonly string[];
}

export interface AttachmentOptions {
  readonly maxTotalBytes?: number;
  readonly reader?: BytesReader;
}

const DEFAULT_MAX_TOTAL = 16 * 1024 * 1024;

export async function buildPrompt(
  text: string,
  refs: RefResolver,
  opts: AttachmentOptions = {},
): Promise<BuiltPrompt> {
  const reader = opts.reader ?? defaultReader;
  const maxTotal = opts.maxTotalBytes ?? DEFAULT_MAX_TOTAL;

  const labels = extractRefs(text);
  const attached: string[] = [];
  const missing: string[] = [];
  const unreadable: string[] = [];
  const images: ImagePart[] = [];

  let used = 0;
  for (const label of labels) {
    const path = refs.resolvePath(label);
    if (!path) {
      missing.push(label);
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = await reader(path);
    } catch {
      unreadable.push(label);
      continue;
    }
    if (!bytes.length || used + bytes.length > maxTotal) {
      unreadable.push(label);
      continue;
    }
    used += bytes.length;
    images.push({
      type: "image",
      data: Buffer.from(bytes).toString("base64"),
      mime: mimeFromPath(path),
      source: path,
    });
    attached.push(label);
  }

  const parts: ContentPart[] = [];
  const trimmed = text.trim();
  if (trimmed.length) {
    const textPart: TextPart = { type: "text", text };
    parts.push(textPart);
  }
  for (const img of images) parts.push(img);

  if (!parts.length) parts.push({ type: "text", text } satisfies TextPart);

  return { parts, attached, missing, unreadable };
}

export function expandRefsInText(text: string, refs: RefResolver): string {
  if (refs.expand) return refs.expand(text);
  return text.replace(REF_RE, (raw) => {
    const label = normalizeRef(raw);
    return refs.resolvePath(label) ?? raw;
  });
}
