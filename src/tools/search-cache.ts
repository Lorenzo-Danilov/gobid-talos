import type { Stats } from "node:fs";
import { readFile } from "node:fs/promises";

export interface SearchText {
  readonly text: string | null;
  secret?: boolean;
  masked?: string;
}

interface Entry extends SearchText {
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly size: number;
  readonly ino: number;
  readonly dev: number;
}

const BUDGET_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 50_000;
const entries = new Map<string, Entry>();
let cachedBytes = 0;

function weight(entry: Entry): number {
  return entry.text === null ? 0 : entry.size;
}

function sameFile(entry: Entry, info: Stats): boolean {
  return entry.mtimeMs === info.mtimeMs && entry.ctimeMs === info.ctimeMs && entry.size === info.size
    && entry.ino === info.ino && entry.dev === info.dev;
}

function forget(abs: string): void {
  const old = entries.get(abs);
  if (!old) return;
  cachedBytes -= weight(old);
  entries.delete(abs);
}

function cacheEntry(abs: string, entry: Entry): void {
  forget(abs);
  const size = weight(entry);
  if (size > BUDGET_BYTES) return;
  for (const [oldest] of entries) {
    if (cachedBytes + size <= BUDGET_BYTES && entries.size < MAX_ENTRIES) break;
    forget(oldest);
  }
  entries.set(abs, entry);
  cachedBytes += size;
}

export async function readSearchText(abs: string, info: Stats): Promise<SearchText> {
  const hit = entries.get(abs);
  if (hit && sameFile(hit, info)) {
    entries.delete(abs);
    entries.set(abs, hit);
    return hit;
  }
  const raw = await readFile(abs, "utf8");
  const entry: Entry = {
    mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, size: info.size, ino: info.ino, dev: info.dev,
    text: raw.includes("\u0000") ? null : raw,
  };
  cacheEntry(abs, entry);
  return entry;
}

export function clearSearchTextCache(): void {
  entries.clear();
  cachedBytes = 0;
}

export function searchTextCacheBytes(): number {
  return cachedBytes;
}
