import type { Stats } from "node:fs";

export interface WindowCheckpoint {
  readonly bytes: number;
  readonly lines: number;
  readonly rest: string;
}

interface FileCheckpoints {
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly size: number;
  readonly ino: number;
  readonly dev: number;
  readonly points: Map<number, WindowCheckpoint>;
}

const MAX_FILES = 32;
const MAX_REST_CHARS = 65_536;
const files = new Map<string, FileCheckpoints>();

function current(abs: string, info: Stats): FileCheckpoints | undefined {
  const entry = files.get(abs);
  if (!entry) return undefined;
  if (entry.mtimeMs === info.mtimeMs && entry.ctimeMs === info.ctimeMs && entry.size === info.size
    && entry.ino === info.ino && entry.dev === info.dev) return entry;
  files.delete(abs);
  return undefined;
}

export function windowCheckpoint(abs: string, info: Stats, beforeLine: number): WindowCheckpoint | undefined {
  const entry = current(abs, info);
  if (!entry) return undefined;
  files.delete(abs);
  files.set(abs, entry);
  let best: WindowCheckpoint | undefined;
  for (const point of entry.points.values()) {
    if (point.lines <= beforeLine && (!best || point.bytes > best.bytes)) best = point;
  }
  return best;
}

export function recordWindowCheckpoint(abs: string, info: Stats, point: WindowCheckpoint): void {
  if (point.rest.length > MAX_REST_CHARS) return;
  let entry = current(abs, info);
  if (!entry) {
    entry = { mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, size: info.size, ino: info.ino, dev: info.dev, points: new Map() };
    files.set(abs, entry);
    for (const oldest of files.keys()) {
      if (files.size <= MAX_FILES) break;
      files.delete(oldest);
    }
  }
  entry.points.set(point.bytes, point);
}

export function endsMidCharacter(bytes: Uint8Array): boolean {
  for (let back = 1; back <= Math.min(4, bytes.length); back++) {
    const byte = bytes[bytes.length - back]!;
    if ((byte & 0xc0) === 0x80) continue;
    const need = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return need > back;
  }
  return bytes.length > 0;
}

export function clearWindowCheckpoints(): void {
  files.clear();
}
