import { tr } from "./i18n.js";
import { oneLine, plainText, truncateCells } from "./terminal-text.js";

const MAX_JSON = 512_000;

export function parsedJson(text: string): unknown {
  if (!/^[[{]/.test(text) || text.length > MAX_JSON) return undefined;
  try { return JSON.parse(text) as unknown; } catch { return undefined; }
}

export function jsonSummary(text: string): string | null {
  const value = parsedJson(text);
  if (Array.isArray(value)) return value.length === 1 ? tr("1 elemento", "1 element") : tr("{count} elementi", "{count} elements", { count: value.length });
  if (!value || typeof value !== "object") return null;
  const said = ["error", "summary", "message", "detail", "title", "text"].map(key => (value as Record<string, unknown>)[key]).find(item => typeof item === "string" && item.trim());
  return typeof said === "string" ? truncateCells(oneLine(plainText(said)).trim(), 120) : tr("Fatto", "Done");
}
