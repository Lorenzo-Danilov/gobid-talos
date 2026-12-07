import type { ToolResultPart } from "./types.js";

export function normalizedToolMedia(value: unknown): ToolResultPart["media"] {
  if (!Array.isArray(value)) return undefined;
  const media = value.filter((item) => item && typeof item === "object").flatMap((item) => {
    const row = item as Record<string, unknown>;
    const mime = String(row["mimeType"] ?? row["mime"] ?? "").toLowerCase();
    const data = String(row["data"] ?? "").replace(/\s+/g, "");
    if (!/^image\/(?:png|jpeg|jpg|webp|gif)$/.test(mime) || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) return [];
    if (data.length * 0.75 > 5 * 1024 * 1024) return [];
    return [{
      type: "image" as const, mime: mime === "image/jpg" ? "image/jpeg" : mime, data,
      ...(row["source"] ? { source: String(row["source"]).slice(0, 160) } : {}),
    }];
  }).slice(0, 4);
  return media.length ? media : undefined;
}
