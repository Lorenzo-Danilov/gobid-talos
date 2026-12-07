import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { prepareSessionFile, sessionFilePath, validateSessionId } from "./session.js";


export const SESSION_RECORD_TYPES = [
  "usage",
  "timing",
  "memory",
  "room",
  "rooms",
  "context_frame",
  "migration",
] as const;
export type SessionRecordType = typeof SESSION_RECORD_TYPES[number];

export interface SessionRecord<T = unknown> {
  readonly type: SessionRecordType;
  readonly data: T;
  readonly legacy?: true;
  readonly seq?: number;
}

const RECORD_TYPES = new Set<string>(SESSION_RECORD_TYPES);
const PREFIX = /^\{"type":"([a-z_]+)"/;

export function sessionDataDir(sessionDir: string, id: string): string {
  return join(resolve(sessionDir), validateSessionId(id));
}

function prepareLexical(sessionDir: string, id: string): string {
  return sessionFilePath(sessionDir, id);
}

export function appendSessionRecords(sessionDir: string, id: string, records: readonly SessionRecord[]): string {
  const { file } = prepareSessionFile(sessionDir, id);
  if (!records.length) return file;
  const text = records.map((record) => {
    if (!RECORD_TYPES.has(record.type)) throw new Error(`tipo di riga sessione sconosciuto: ${record.type}`);
    return JSON.stringify(record.legacy ? { type: record.type, data: record.data, legacy: true } : { type: record.type, data: record.data }) + "\n";
  }).join("");
  appendFileSync(file, text, { encoding: "utf8", mode: 0o600 });
  return file;
}

interface Cached {
  ino: number;
  dev: number;
  size: number;
  partial: Buffer;
  generation: number;
  seq: number;
  readonly rows: Map<SessionRecordType, SessionRecord[]>;
  readonly corrupt: Map<SessionRecordType, number>;
}

const caches = new Map<string, Cached>();
const MAX_CACHED_FILES = 128;
let generations = 0;

function emptyCache(ino: number, dev: number): Cached {
  return { ino, dev, size: 0, partial: Buffer.alloc(0), generation: ++generations, seq: 0, rows: new Map(), corrupt: new Map() };
}

function ingest(cache: Cached, chunk: Buffer): void {
  const data = cache.partial.length ? Buffer.concat([cache.partial, chunk]) : chunk;
  const end = data.lastIndexOf(0x0a);
  if (end < 0) { cache.partial = data; return; }
  cache.partial = Buffer.from(data.subarray(end + 1));
  const text = data.subarray(0, end).toString("utf8");
  for (const line of text.split("\n")) {
    const match = PREFIX.exec(line);
    if (!match || !RECORD_TYPES.has(match[1]!)) continue;
    try {
      const row = JSON.parse(line) as SessionRecord & { seq?: number };
      row.seq = cache.seq++;
      const type = row.type as SessionRecordType;
      const list = cache.rows.get(type) ?? [];
      list.push(row);
      cache.rows.set(type, list);
    } catch {
      const type = match[1] as SessionRecordType;
      cache.corrupt.set(type, (cache.corrupt.get(type) ?? 0) + 1);
    }
  }
}

function refresh(file: string): Cached | null {
  let stat;
  try {
    stat = statSync(file);
    if (!stat.isFile()) return null;
  } catch {
    caches.delete(file);
    return null;
  }
  let cache = caches.get(file);
  if (!cache || cache.ino !== stat.ino || cache.dev !== stat.dev || stat.size < cache.size) {
    cache = emptyCache(stat.ino, stat.dev);
  }
  caches.delete(file);
  caches.set(file, cache);
  while (caches.size > MAX_CACHED_FILES) caches.delete(caches.keys().next().value!);
  if (stat.size === cache.size) return cache;
  const length = stat.size - cache.size;
  const buffer = Buffer.allocUnsafe(length);
  let read = 0;
  const fd = openSync(file, "r");
  try {
    while (read < length) {
      const n = readSync(fd, buffer, read, length - read, cache.size + read);
      if (n <= 0) break;
      read += n;
    }
  } finally {
    closeSync(fd);
  }
  cache.size += read;
  ingest(cache, buffer.subarray(0, read));
  return cache;
}

export interface SessionRecordsView<T> {
  readonly records: readonly SessionRecord<T>[];
  readonly generation: number;
  readonly corrupt: number;
}

export function readSessionRecords<T = unknown>(file: string, type: SessionRecordType): SessionRecordsView<T> {
  if (lstatExistsAsLink(file)) return { records: [], generation: 0, corrupt: 0 };
  const cache = refresh(file);
  if (!cache) return { records: [], generation: 0, corrupt: 0 };
  return { records: (cache.rows.get(type) ?? []) as SessionRecord<T>[], generation: cache.generation, corrupt: cache.corrupt.get(type) ?? 0 };
}

export function sessionRecordsSignature(file: string, types: readonly SessionRecordType[]): string {
  if (lstatExistsAsLink(file)) return "link";
  const cache = refresh(file);
  if (!cache) return "missing";
  return `${cache.generation}:${types.map((type) => cache.rows.get(type)?.length ?? 0).join(",")}`;
}

export function sessionLogFile(sessionDir: string, id: string): string {
  return prepareLexical(sessionDir, id);
}

function lstatExistsAsLink(file: string): boolean {
  try { return lstatSync(file).isSymbolicLink(); } catch { return false; }
}

export function ensureSessionDataDir(sessionDir: string, id: string, ...parts: string[]): string {
  const base = sessionDataDir(sessionDir, id);
  const target = join(base, ...parts);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  if (lstatSync(base).isSymbolicLink()) throw new Error("La cartella dati della sessione e' un collegamento");
  return target;
}

export function sessionDataDirExists(sessionDir: string, id: string): boolean {
  try { return existsSync(sessionDataDir(sessionDir, id)); } catch { return false; }
}

export function clearSessionLogCache(): void {
  caches.clear();
}

export interface MigrationMarker {
  readonly component: string;
  readonly source: string;
  readonly bytes: number;
  readonly at: number;
}

export function legacyMigrated(sessionDir: string, id: string, component: string, source: string, bytes: number): boolean {
  const { records } = readSessionRecords<MigrationMarker>(sessionLogFile(sessionDir, id), "migration");
  return records.some((row) => row.data.component === component && row.data.source === source && row.data.bytes === bytes);
}

export function migrateLegacyFile(
  sessionDir: string,
  id: string,
  component: string,
  legacyPath: string,
  convert: (raw: string) => readonly SessionRecord[],
  options: { readonly dryRun?: boolean; readonly remove?: (path: string) => void } = {},
): { readonly migrated: boolean; readonly records: number; readonly bytes: number } {
  let stat;
  try { stat = lstatSync(legacyPath); } catch { return { migrated: false, records: 0, bytes: 0 }; }
  if (!stat.isFile() || stat.isSymbolicLink()) return { migrated: false, records: 0, bytes: 0 };
  const source = legacyPath.slice(dirname(sessionLogFile(sessionDir, id)).length + 1).replaceAll("\\", "/");
  const already = legacyMigrated(sessionDir, id, component, source, stat.size);
  const raw = already ? "" : readFileUtf8(legacyPath, stat.size);
  const rows = already ? [] : convert(raw);
  if (options.dryRun) return { migrated: true, records: rows.length, bytes: stat.size };
  if (!already) {
    const marker: MigrationMarker = { component, source, bytes: stat.size, at: Date.now() };
    appendSessionRecords(sessionDir, id, [...rows.map((row) => ({ ...row, legacy: true as const })), { type: "migration", data: marker }]);
  }
  (options.remove ?? unlinkQuiet)(legacyPath);
  return { migrated: true, records: rows.length, bytes: stat.size };
}

function readFileUtf8(path: string, size: number): string {
  const buffer = Buffer.allocUnsafe(size);
  const fd = openSync(path, "r");
  let read = 0;
  try {
    while (read < size) {
      const n = readSync(fd, buffer, read, size - read, read);
      if (n <= 0) break;
      read += n;
    }
  } finally {
    closeSync(fd);
  }
  return buffer.subarray(0, read).toString("utf8");
}

function unlinkQuiet(path: string): void {
  try { unlinkSync(path); } catch { }
}

export function parseJsonLines(raw: string): unknown[] {
  const out: unknown[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { }
  }
  return out;
}
