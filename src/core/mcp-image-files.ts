import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpContentBlock } from "../mcp/protocol.js";


const MAX_IMAGES = 8;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/bmp": "bmp",
};

export function mcpImageFilesEnabled(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|off|false|no)$/i.test((env["TALOS_MCP_IMAGE_FILES"] ?? "").trim());
}

function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64) || "x";
}

export function saveMcpImages(content: readonly McpContentBlock[] | undefined, options: {
  readonly toolName: string; readonly callId: string; readonly sessionId?: string; readonly baseDir?: string;
}): string[] {
  const images = (content ?? []).filter((part): part is Extract<McpContentBlock, { type: "image" }> => part.type === "image").slice(0, MAX_IMAGES);
  if (!images.length) return [];
  const dir = join(options.baseDir ?? join(tmpdir(), "talos-mcp-images"), safeSegment(options.sessionId ?? "session"));
  const paths: string[] = [];
  images.forEach((image, index) => {
    const ext = EXTENSIONS[image.mimeType.toLowerCase()];
    if (!ext || !image.data) return;
    const bytes = Buffer.from(image.data, "base64");
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return;
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = join(dir, `${safeSegment(options.toolName)}-${safeSegment(options.callId)}-${index + 1}.${ext}`);
      writeFileSync(file, bytes, { mode: 0o600 });
      paths.push(file);
    } catch { }
  });
  return paths;
}

export function mcpImageNote(paths: readonly string[]): string {
  if (!paths.length) return "";
  return `\n[immagin${paths.length === 1 ? "e salvata" : "i salvate"} anche su file: ${paths.join(", ")}]`;
}
