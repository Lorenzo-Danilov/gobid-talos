import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { prepareSessionFile, sessionFilePath, tornLinePrefix, validateSessionId } from "./session.js";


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
  let size = 0;
  try { size = statSync(file).size; } catch { }
  appendFileSync(file, tornLinePrefix(file, size) + text, { encoding: "utf8", mode: 0o600 });
  return file;
}

interface TypeRows {
  readonly offsets: number[];
  readonly lengths: number[];
  readonly seqs: number[];
  parsed: SessionRecord[];
  parsedBytes: number;
}

interface Cached {
  ino: number;
  dev: number;
  size: number;
  partial: Buffer;
  generation: number;
  seq: number;
  readonly rows: Map<string, TypeRows>;
  readonly corrupt: Map<string, number>;
}

export interface SessionLogCacheConfig {
  readonly chunkBytes: number;
  readonly parsedBudgetBytes: number;
}

const caches = new Map<string, Cached>();
const parsedUse = new Map<string, number>();
const MAX_CACHED_FILES = 128;
const TYPE_PREFIX = Buffer.from('{"type":"');
let generations = 0;
let parsedTotal = 0;
let cacheConfig: SessionLogCacheConfig = { chunkBytes: 4 << 20, parsedBudgetBytes: 32 << 20 };

export function configureSessionLogCache(next: Partial<SessionLogCacheConfig>): SessionLogCacheConfig {
  const previous = cacheConfig;
  cacheConfig = { ...previous, ...next };
  return previous;
}

function emptyCache(ino: number, dev: number): Cached {
  return { ino, dev, size: 0, partial: Buffer.alloc(0), generation: ++generations, seq: 0, rows: new Map(), corrupt: new Map() };
}

function typeRows(cache: Cached, type: string): TypeRows {
  const existing = cache.rows.get(type);
  if (existing) return existing;
  const created: TypeRows = { offsets: [], lengths: [], seqs: [], parsed: [], parsedBytes: 0 };
  cache.rows.set(type, created);
  return created;
}

function ingestLine(cache: Cached, data: Buffer, start: number, end: number, fileOffset: number): void {
  if (end - start < TYPE_PREFIX.length || data.compare(TYPE_PREFIX, 0, TYPE_PREFIX.length, start, start + TYPE_PREFIX.length) !== 0) return;
  const line = data.toString("utf8", start, end);
  const match = PREFIX.exec(line);
  if (!match || !RECORD_TYPES.has(match[1]!)) return;
  try {
    const row = JSON.parse(line) as { type: unknown };
    const rows = typeRows(cache, row.type as string);
    rows.offsets.push(fileOffset);
    rows.lengths.push(end - start);
    rows.seqs.push(cache.seq++);
  } catch {
    const type = match[1]!;
    cache.corrupt.set(type, (cache.corrupt.get(type) ?? 0) + 1);
  }
}

function ingest(cache: Cached, chunk: Buffer, chunkOffset: number): void {
  const data = cache.partial.length ? Buffer.concat([cache.partial, chunk]) : chunk;
  const dataOffset = chunkOffset - cache.partial.length;
  let start = 0;
  for (let end = data.indexOf(0x0a, start); end >= 0; end = data.indexOf(0x0a, start)) {
    ingestLine(cache, data, start, end, dataOffset + start);
    start = end + 1;
  }
  cache.partial = Buffer.from(data.subarray(start));
}

function readAt(fd: number, buffer: Buffer, position: number): number {
  let read = 0;
  while (read < buffer.length) {
    const n = readSync(fd, buffer, read, buffer.length - read, position + read);
    if (n <= 0) break;
    read += n;
  }
  return read;
}

function refresh(file: string, maxBytes = Infinity): Cached | null {
  let stat;
  try {
    stat = statSync(file);
    if (!stat.isFile()) return null;
  } catch {
    dropCache(file);
    return null;
  }
  let cache = caches.get(file);
  if (!cache || cache.ino !== stat.ino || cache.dev !== stat.dev || stat.size < cache.size) {
    dropCache(file);
    cache = emptyCache(stat.ino, stat.dev);
  }
  caches.delete(file);
  caches.set(file, cache);
  while (caches.size > MAX_CACHED_FILES) dropCache(caches.keys().next().value!);
  if (stat.size === cache.size) return cache;
  const start = cache.size;
  const buffer = Buffer.allocUnsafe(Math.max(1, Math.min(cacheConfig.chunkBytes, stat.size - cache.size, maxBytes)));
  const fd = openSync(file, "r");
  try {
    while (cache.size < stat.size && cache.size - start < maxBytes) {
      const want = Math.min(buffer.length, stat.size - cache.size);
      const read = readAt(fd, buffer.subarray(0, want), cache.size);
      if (read <= 0) break;
      const offset = cache.size;
      cache.size += read;
      ingest(cache, buffer.subarray(0, read), offset);
      if (read < want) break;
    }
  } finally {
    closeSync(fd);
  }
  return cache;
}

function dropCache(file: string): void {
  const cache = caches.get(file);
  if (!cache) return;
  for (const [type, rows] of cache.rows) releaseParsed(file, type, rows);
  caches.delete(file);
}

function releaseParsed(file: string, type: string, rows: TypeRows): void {
  parsedTotal -= rows.parsedBytes;
  rows.parsed = [];
  rows.parsedBytes = 0;
  parsedUse.delete(`${file}\0${type}`);
}

function parseRows(file: string, rows: TypeRows, from: number, to: number): SessionRecord[] {
  return parseIndices(file, rows, Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k));
}

function parseIndices(file: string, rows: TypeRows, indices: readonly number[]): SessionRecord[] {
  const out: SessionRecord[] = [];
  if (!indices.length) return out;
  const fd = openSync(file, "r");
  try {
    let block = Buffer.alloc(0);
    let blockStart = 0;
    let blockLength = 0;
    for (let k = 0; k < indices.length; k++) {
      const i = indices[k]!;
      const offset = rows.offsets[i]!, length = rows.lengths[i]!;
      if (offset < blockStart || offset + length > blockStart + blockLength) {
        const last = indices[indices.length - 1]!;
        const span = last >= i ? rows.offsets[last]! + rows.lengths[last]! - offset : length;
        const size = Math.max(length, Math.min(cacheConfig.chunkBytes, span));
        if (block.length < size) block = Buffer.allocUnsafe(size);
        blockStart = offset;
        blockLength = readAt(fd, block.subarray(0, size), offset);
        if (blockLength < length) throw new Error(`log di sessione accorciato durante la lettura: ${file}`);
      }
      const row = JSON.parse(block.toString("utf8", offset - blockStart, offset - blockStart + length)) as SessionRecord & { seq?: number };
      row.seq = rows.seqs[i]!;
      out.push(row);
    }
  } finally {
    closeSync(fd);
  }
  return out;
}

function parsedRecords(file: string, type: string, rows: TypeRows): SessionRecord[] {
  const count = rows.offsets.length;
  if (rows.parsed.length < count) {
    const fresh = parseRows(file, rows, rows.parsed.length, count);
    for (const row of fresh) rows.parsed.push(row);
    let bytes = 0;
    for (let i = count - fresh.length; i < count; i++) bytes += rows.lengths[i]!;
    rows.parsedBytes += bytes;
    parsedTotal += bytes;
  }
  const key = `${file}\0${type}`;
  parsedUse.delete(key);
  parsedUse.set(key, rows.parsedBytes);
  const records = rows.parsed;
  for (const victim of parsedUse.keys()) {
    if (parsedTotal <= cacheConfig.parsedBudgetBytes) break;
    if (victim === key) continue;
    const [victimFile, victimType] = victim.split("\0") as [string, string];
    const victimRows = caches.get(victimFile)?.rows.get(victimType);
    if (victimRows) releaseParsed(victimFile, victimType, victimRows);
    else parsedUse.delete(victim);
  }
  if (parsedTotal > cacheConfig.parsedBudgetBytes) releaseParsed(file, type, rows);
  return records;
}

export interface SessionRecordsView<T> {
  readonly records: readonly SessionRecord<T>[];
  readonly generation: number;
  readonly corrupt: number;
}

export interface SessionRecordsSlice<T> extends SessionRecordsView<T> {
  readonly total: number;
}

export function readSessionRecords<T = unknown>(file: string, type: SessionRecordType): SessionRecordsView<T> {
  if (lstatExistsAsLink(file)) return { records: [], generation: 0, corrupt: 0 };
  const cache = refresh(file);
  if (!cache) return { records: [], generation: 0, corrupt: 0 };
  const rows = cache.rows.get(type);
  return { records: (rows ? parsedRecords(file, type, rows) : []) as SessionRecord<T>[], generation: cache.generation, corrupt: cache.corrupt.get(type) ?? 0 };
}

interface PresenceMemo {
  readonly ino: number;
  readonly dev: number;
  readonly key: string;
  scanned: number;
  found: boolean;
}

const presence = new Map<string, PresenceMemo>();
const TYPE_KEY = Buffer.from('"type":"');

function lineHasType(data: Buffer, start: number, end: number, wanted: ReadonlySet<string>): boolean {
  if (end - start < TYPE_PREFIX.length || data.compare(TYPE_PREFIX, 0, TYPE_PREFIX.length, start, start + TYPE_PREFIX.length) !== 0) return false;
  const quote = data.indexOf(0x22, start + TYPE_PREFIX.length);
  if (quote < 0 || quote >= end) return false;
  const prefixType = data.toString("latin1", start + TYPE_PREFIX.length, quote);
  if (!RECORD_TYPES.has(prefixType)) return false;
  const again = data.indexOf(TYPE_KEY, quote);
  if (!wanted.has(prefixType) && (again < 0 || again >= end)) return false;
  try {
    const row = JSON.parse(data.toString("utf8", start, end)) as { type?: unknown };
    return typeof row.type === "string" && wanted.has(row.type);
  } catch {
    return false;
  }
}

function scanForTypes(file: string, from: number, size: number, wanted: ReadonlySet<string>): { readonly found: boolean; readonly scanned: number } {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(Math.max(1, Math.min(cacheConfig.chunkBytes, size - from)));
    let carry = Buffer.alloc(0);
    let lineStart = from;
    let position = from;
    while (position < size) {
      const read = readAt(fd, buffer.subarray(0, Math.min(buffer.length, size - position)), position);
      if (read <= 0) break;
      const data = carry.length ? Buffer.concat([carry, buffer.subarray(0, read)]) : buffer.subarray(0, read);
      const dataOffset = position - carry.length;
      position += read;
      let start = 0;
      for (let end = data.indexOf(0x0a); end >= 0; end = data.indexOf(0x0a, start)) {
        if (lineHasType(data, start, end, wanted)) return { found: true, scanned: dataOffset + end + 1 };
        start = end + 1;
      }
      lineStart = dataOffset + start;
      carry = Buffer.from(data.subarray(start));
    }
    return { found: false, scanned: lineStart };
  } finally {
    closeSync(fd);
  }
}

export function sessionLogHasRecords(file: string, types: readonly SessionRecordType[]): boolean {
  if (lstatExistsAsLink(file)) return false;
  let stat;
  try {
    stat = statSync(file);
    if (!stat.isFile()) return false;
  } catch {
    presence.delete(file);
    return false;
  }
  const cache = caches.get(file);
  if (cache && cache.ino === stat.ino && cache.dev === stat.dev && cache.size === stat.size) return types.some((type) => (cache.rows.get(type)?.offsets.length ?? 0) > 0);
  const key = [...types].sort().join(",");
  let memo = presence.get(file);
  if (!memo || memo.ino !== stat.ino || memo.dev !== stat.dev || memo.key !== key || stat.size < memo.scanned) {
    memo = { ino: stat.ino, dev: stat.dev, key, scanned: 0, found: false };
    presence.set(file, memo);
  }
  if (memo.found || memo.scanned >= stat.size) return memo.found;
  const result = scanForTypes(file, memo.scanned, stat.size, new Set(types));
  memo.found = result.found;
  memo.scanned = result.scanned;
  return memo.found;
}

export function primeSessionLog(file: string, maxBytes: number): boolean {
  if (lstatExistsAsLink(file)) return true;
  const cache = refresh(file, Math.max(1, maxBytes));
  if (!cache) return true;
  try { return cache.size >= statSync(file).size; } catch { return true; }
}

export function readSessionRecordsFrom<T = unknown>(file: string, type: SessionRecordType, from: number, to = Infinity): SessionRecordsSlice<T> {
  if (lstatExistsAsLink(file)) return { records: [], total: 0, generation: 0, corrupt: 0 };
  const cache = refresh(file);
  if (!cache) return { records: [], total: 0, generation: 0, corrupt: 0 };
  const rows = cache.rows.get(type);
  const total = rows?.offsets.length ?? 0;
  const start = Math.max(0, from);
  const end = Math.min(total, to);
  const records = !rows || start >= end ? []
    : rows.parsed.length >= end ? rows.parsed.slice(start, end)
    : parseRows(file, rows, start, end);
  return { records: records as SessionRecord<T>[], total, generation: cache.generation, corrupt: cache.corrupt.get(type) ?? 0 };
}

export function readSessionRecordsAt<T = unknown>(file: string, type: SessionRecordType, indices: readonly number[]): SessionRecordsSlice<T> {
  if (lstatExistsAsLink(file)) return { records: [], total: 0, generation: 0, corrupt: 0 };
  const cache = refresh(file);
  if (!cache) return { records: [], total: 0, generation: 0, corrupt: 0 };
  const rows = cache.rows.get(type);
  const total = rows?.offsets.length ?? 0;
  const wanted = indices.filter((index) => Number.isInteger(index) && index >= 0 && index < total);
  const records = !rows ? [] : rows.parsed.length >= total ? wanted.map((index) => rows.parsed[index]!) : parseIndices(file, rows, wanted);
  return { records: records as SessionRecord<T>[], total, generation: cache.generation, corrupt: cache.corrupt.get(type) ?? 0 };
}

export function countSessionRecords(file: string, type: SessionRecordType): number {
  if (lstatExistsAsLink(file)) return 0;
  return refresh(file)?.rows.get(type)?.offsets.length ?? 0;
}

export function sessionRecordsSignature(file: string, types: readonly SessionRecordType[]): string {
  if (lstatExistsAsLink(file)) return "link";
  const cache = refresh(file);
  if (!cache) return "missing";
  return `${cache.generation}:${types.map((type) => cache.rows.get(type)?.offsets.length ?? 0).join(",")}`;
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
  presence.clear();
  parsedUse.clear();
  parsedTotal = 0;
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
