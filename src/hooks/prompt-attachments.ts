import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { ContentPart } from "../core/types.js";

export interface HookPromptAttachment { readonly type: "image" | "document"; readonly media_type?: string; readonly file_path?: string }

const EXTENSIONS: Readonly<Record<string, string>> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" };

function savedImage(data: string, mime: string, directory: string | null | undefined): string | undefined {
  if (!directory) return undefined;
  try {
    const folder = join(directory, "prompt-images"), file = join(folder, createHash("sha256").update(data).digest("hex").slice(0, 24) + (EXTENSIONS[mime] ?? ".img"));
    if (!existsSync(file)) { mkdirSync(folder, { recursive: true, mode: 0o700 }); writeFileSync(file, Buffer.from(data, "base64"), { mode: 0o600 }); }
    return file;
  } catch { return undefined; }
}

export function hookPromptAttachments(parts: readonly ContentPart[], directory?: string | null): readonly HookPromptAttachment[] {
  return parts.flatMap((part): HookPromptAttachment[] => {
    if (part.type === "image") {
      const path = part.source && isAbsolute(part.source) && existsSync(part.source) ? part.source : savedImage(part.data, part.mime, directory);
      return [{ type: "image", media_type: part.mime, ...(path ? { file_path: path } : {}) }];
    }
    if (part.type === "attachment" && part.kind === "document") return [{ type: "document", media_type: part.mime }];
    return [];
  });
}
