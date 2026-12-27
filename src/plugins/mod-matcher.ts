import { types } from "node:util";

function matchesOne(pattern: unknown, value: unknown): boolean {
  if (Array.isArray(value)) return value.some(item => matchesOne(pattern, item));
  if (types.isRegExp(pattern)) {
    if (value === null || !["string", "number", "boolean"].includes(typeof value)) return false;
    pattern.lastIndex = 0;
    return pattern.test(String(value));
  }
  if (pattern && typeof pattern === "object") return Boolean(value) && typeof value === "object" && matchesMod(pattern as Record<string, unknown>, value as Record<string, unknown>);
  return pattern === value;
}

export function matchesModValue(pattern: unknown, value: unknown): boolean {
  return Array.isArray(pattern) ? pattern.some(item => matchesModValue(item, value)) : matchesOne(pattern, value);
}

export function matchesMod(matcher: Readonly<Record<string, unknown>>, input: Readonly<Record<string, unknown>>): boolean {
  return Object.entries(matcher).every(([key, pattern]) => key === "plugin" && (pattern === "*" || Array.isArray(pattern) && pattern.includes("*")) || matchesModValue(pattern, input[key]));
}
