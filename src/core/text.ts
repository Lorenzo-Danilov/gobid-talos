import { sanitizeText } from "./text-sanitize.js";

export function collapseSpaces(value: string): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function sanitizedLine(value: string): string {
  return collapseSpaces(sanitizeText(value));
}

export function quoteSafe(value: string): string {
  return collapseSpaces(value).replace(/"/g, "'");
}

export function sanitizedQuote(value: string): string {
  return quoteSafe(sanitizeText(value));
}

export function clipEnd(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}

export function clipHard(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

export function clipDots(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 3) + "...";
}

export function quotedLine(value: string, max: number): string {
  return clipEnd(quoteSafe(value), max);
}

export function collapsedLine(value: string, max: number): string {
  return clipHard(collapseSpaces(value), max);
}

export function quoteSlice(s: string, max = 200): string {
  return s.replace(/"/g, "'").slice(0, max);
}

export function unquote(s: string): string {
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) return s.slice(1, -1);
  return s;
}

export function lastPathPart(path: string): string {
  return path.split(/[\\/]+/).filter(Boolean).at(-1) ?? "";
}

export function baseName(path: string): string {
  return lastPathPart(path) || path;
}

export function quoteForShell(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

export function quoteForPowerShell(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'";
}

export function hexMask(value: number): string {
  return `0x${value.toString(16).padStart(4, "0")}`;
}

export function joinDotted(parts: readonly string[]): string {
  return parts.filter(Boolean).join(" · ");
}

export function escapeXml(text: string): string {
  return text.replace(/[&<>"]/g, char => char === "&" ? "&amp;" : char === "<" ? "&lt;" : char === ">" ? "&gt;" : "&quot;");
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?\n])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normalizeKey(s: string): string {
  return sanitizedLine(s).toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
}
