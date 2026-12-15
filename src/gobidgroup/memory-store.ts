import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { withLockSync } from "./file-lock.js";
import { plainScope } from "../core/session-layout.js";
import {
  appendSessionRecords,
  sessionLogHasRecords,
  migrateLegacyFile,
  parseJsonLines,
  readSessionRecordsFrom,
  sessionLogFile,
  type SessionRecordType,
} from "../core/session-log.js";
import { MemorySearchIndex } from "./memory-search-index.js";
import { isRecord } from "../core/values.js";
import { distinctNonEmpty } from "../core/values.js";
import { asciiTerms } from "./ascii-terms.js";


export type MemoryDomain =
  | "rooms"
  | "plan"
  | "vision"
  | "notes"
  | "skills"
  | "assets"
  | "decisions"
  | "kingdom"
  | "system"
  | "files"
  | "code"
  | string;

export interface MemoryLink {
  readonly rel: string;
  readonly target: string;
  readonly domain?: MemoryDomain;
}

export interface MemoryEvent {
  readonly id: string;
  readonly type: string;
  readonly domain: MemoryDomain;
  readonly subject: string;
  readonly summary: string;
  readonly body: string;
  readonly terms: readonly string[];
  readonly links: readonly MemoryLink[];
  readonly payload: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
}

export type MemoryEventInput = Partial<Pick<MemoryEvent, "id" | "body" | "terms" | "links" | "payload" | "createdAt">> &
  Pick<MemoryEvent, "type" | "domain" | "subject" | "summary">;

export interface MemoryQuery {
  readonly domain?: MemoryDomain;
  readonly type?: string;
  readonly subject?: string;
  readonly limit?: number;
}

export interface MemorySearchOptions {
  readonly domain?: MemoryDomain;
  readonly type?: string;
  readonly limit?: number;
}

export interface MemorySearchHit {
  readonly event: MemoryEvent;
  readonly score: number;
}

export interface MemoryBatchDraft {
  readonly events: readonly MemoryEvent[];
  allocateId(): string;
}

export interface ListMemoryScopesOptions {
  readonly excludeScope?: string;
  readonly limit?: number;
}

const LEGACY_SCOPE_SUFFIXES = [".memory.events.jsonl", ".rooms.jsonl", ".decisions.jsonl", ".castle.json", ".vision.json"];
const LOG_MEMORY_TYPES: readonly SessionRecordType[] = ["memory", "room", "rooms"];
const OTHER_JSONL = /\.(contracts|test-failures|kingdom\.bus)\.jsonl$/;

export function scopeLogHasMemory(file: string): boolean {
  return sessionLogHasRecords(file, LOG_MEMORY_TYPES);
}

export function listMemoryScopes(sessionDir: string, opts: ListMemoryScopesOptions = {}): readonly string[] {
  if (!existsSync(sessionDir)) return [];
  const scopes = new Map<string, number>();
  const logs = new Map<string, number>();
  let files: string[] = [];
  try {
    files = readdirSync(sessionDir);
  } catch {
    return [];
  }
  for (const file of files) {
    const suffix = LEGACY_SCOPE_SUFFIXES.find((s) => file.endsWith(s));
    const isLog = !suffix && file.endsWith(".jsonl") && !file.startsWith(".") && !OTHER_JSONL.test(file);
    if (!suffix && !isLog) continue;
    const scopeId = file.slice(0, -(suffix ?? ".jsonl").length);
    if (!scopeId || scopeId === opts.excludeScope) continue;
    let mtime = 0;
    try {
      mtime = statSync(join(sessionDir, file)).mtimeMs;
    } catch {
    }
    const target = isLog ? logs : scopes;
    target.set(scopeId, Math.max(target.get(scopeId) ?? 0, mtime));
  }
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 12;
  const byRecency = (a: [string, number], b: [string, number]) => b[1] - a[1] || a[0].localeCompare(b[0]);
  for (const [scopeId, mtime] of [...logs.entries()].sort(byRecency)) {
    if (scopes.has(scopeId)) { scopes.set(scopeId, Math.max(scopes.get(scopeId)!, mtime)); continue; }
    if (scopes.size >= limit * 2) break;
    try { if (scopeLogHasMemory(join(sessionDir, `${scopeId}.jsonl`))) scopes.set(scopeId, mtime); } catch { }
  }
  return [...scopes.entries()]
    .sort(byRecency)
    .slice(0, limit)
    .map(([scopeId]) => scopeId);
}

interface StoreSnapshot {
  readonly events: readonly MemoryEvent[];
  readonly ids: ReadonlySet<string>;
  readonly maxNumericId: number;
  readonly loadedBytes: number;
  readonly partialLine: string;
  readonly logConsumed: number;
  readonly logGeneration: number;
  readonly legacySeen: string;
}

const SNAPSHOT_EVENT_BUDGET = 50_000;
const snapshots = new Map<string, StoreSnapshot>();
let snapshotEvents = 0;

function dropSnapshot(key: string): void {
  const old = snapshots.get(key);
  if (!old) return;
  snapshotEvents -= old.events.length;
  snapshots.delete(key);
}

export function clearMemoryStoreSnapshots(): void {
  snapshots.clear();
  snapshotEvents = 0;
}

interface ScopeLog {
  readonly sessionDir: string;
  readonly scope: string;
  readonly path: string;
}

export class MemoryStore {
  private events: MemoryEvent[] = [];
  private readonly ids = new Set<string>();
  private maxNumericId = 0;
  private loadedBytes = 0;
  private partialLine = "";
  private readonly searchIndex = new MemorySearchIndex();

  private logConsumed = 0;
  private logGeneration = 0;
  private legacySeen = "";

  private constructor(private readonly file: string, private readonly log: ScopeLog | null) {}

  static open(sessionDir: string, scopeId: string): MemoryStore {
    const scope = plainScope(scopeId);
    const log = scope ? { sessionDir, scope, path: sessionLogFile(sessionDir, scope) } : null;
    const store = new MemoryStore(join(sessionDir, `${scopeId}.memory.events.jsonl`), log);
    const key = `${store.file}\0${log?.path ?? ""}`;
    const snapshot = snapshots.get(key);
    if (snapshot) {
      store.restore(snapshot);
      store.reloadTailFromDisk();
    } else store.reloadFromDisk();
    store.remember(key);
    return store;
  }

  private restore(snapshot: StoreSnapshot): void {
    this.events = [...snapshot.events];
    for (const id of snapshot.ids) this.ids.add(id);
    this.maxNumericId = snapshot.maxNumericId;
    this.loadedBytes = snapshot.loadedBytes;
    this.partialLine = snapshot.partialLine;
    this.logConsumed = snapshot.logConsumed;
    this.logGeneration = snapshot.logGeneration;
    this.legacySeen = snapshot.legacySeen;
  }

  private remember(key: string): void {
    dropSnapshot(key);
    if (!this.events.length || this.events.length > SNAPSHOT_EVENT_BUDGET) return;
    snapshots.set(key, {
      events: [...this.events], ids: new Set(this.ids), maxNumericId: this.maxNumericId, loadedBytes: this.loadedBytes,
      partialLine: this.partialLine, logConsumed: this.logConsumed, logGeneration: this.logGeneration, legacySeen: this.legacySeen,
    });
    snapshotEvents += this.events.length;
    for (const victim of snapshots.keys()) {
      if (snapshotEvents <= SNAPSHOT_EVENT_BUDGET) break;
      if (victim !== key) dropSnapshot(victim);
    }
  }

  count(): number {
    return this.events.length;
  }

  all(): readonly MemoryEvent[] {
    return this.events;
  }

  append(input: MemoryEventInput): MemoryEvent {
    return this.appendMany([input])[0]!;
  }

  appendMany(inputs: readonly MemoryEventInput[]): readonly MemoryEvent[] {
    return this.appendBatch(() => inputs);
  }

  appendBatch(build: (draft: MemoryBatchDraft) => readonly MemoryEventInput[]): readonly MemoryEvent[] {
    const log = this.log;
    return withLockSync(log ? log.path : this.file, () => {
      if (log) this.migrateLegacy(log);
      this.reloadTailFromDisk();
      let cursor = this.maxNumericId;
      const allocateId = (): string => `E${++cursor}`;
      const inputs = build({ events: this.events, allocateId });
      if (!inputs.length) return [];
      const taken = new Set<string>();
      const events = inputs.map((input) => {
        const id = input.id ?? allocateId();
        const key = id.toUpperCase();
        if (this.ids.has(key) || taken.has(key)) {
          throw new Error(`memory-store: id duplicato ${id}`);
        }
        taken.add(key);
        const numeric = /^E(\d+)$/i.exec(id)?.[1];
        if (numeric) cursor = Math.max(cursor, Number(numeric));
        return normalizeEvent({ ...input, id, createdAt: input.createdAt ?? Date.now() });
      });
      if (log) {
        appendSessionRecords(log.sessionDir, log.scope, events.map((data) => ({ type: "memory" as const, data })));
      } else {
        const text = events.map((event) => JSON.stringify(event) + "\n").join("");
        appendFileSync(this.file, text, "utf8");
        this.loadedBytes += Buffer.byteLength(text, "utf8");
      }
      for (const event of events) this.addEvent(event);
      return events;
    });
  }

  refresh(): void {
    this.reloadTailFromDisk();
  }

  private migrateLegacy(log: ScopeLog): void {
    if (!existsSync(this.file)) return;
    migrateLegacyFile(log.sessionDir, log.scope, "memory", this.file,
      (raw) => parseJsonLines(raw).map((data) => ({ type: "memory" as const, data })));
  }

  private legacyStamp(): string {
    try { const stat = statSync(this.file); return `${stat.size}:${stat.mtimeMs}`; } catch { return "missing"; }
  }

  private reloadLogTail(log: ScopeLog): void {
    const view = readSessionRecordsFrom<Partial<MemoryEvent>>(log.path, "memory", this.logConsumed);
    if (view.generation !== this.logGeneration || this.legacyStamp() !== this.legacySeen) {
      this.reloadFromDisk();
      return;
    }
    for (const row of view.records) {
      try { this.addEvent(normalizeEvent(row.data)); } catch { }
    }
    this.logConsumed = view.total;
  }

  query(q: MemoryQuery = {}): readonly MemoryEvent[] {
    const out = this.events.filter((e) => {
      if (q.domain && e.domain !== q.domain) return false;
      if (q.type && e.type !== q.type) return false;
      if (q.subject && e.subject.toLowerCase() !== q.subject.toLowerCase()) return false;
      return true;
    });
    return typeof q.limit === "number" && q.limit > 0 ? out.slice(0, q.limit) : out;
  }

  byIds(ids: readonly string[]): readonly MemoryEvent[] {
    const want = new Set(ids.map((id) => id.toUpperCase()));
    return this.events.filter((e) => want.has(e.id.toUpperCase()));
  }

  search(query: string, opts: MemorySearchOptions = {}): readonly MemorySearchHit[] {
    const limit = opts.limit && opts.limit > 0 ? opts.limit : 5;
    const pool = this.query({ domain: opts.domain, type: opts.type });
    const qTokens = distinctNonEmpty(memoryTerms(query));
    if (!qTokens.length) {
      return pool.slice(-limit).reverse().map((event) => ({ event, score: 0 }));
    }

    const n = pool.length || 1;
    const unfiltered = !opts.domain && !opts.type && pool.length === this.events.length;
    if (unfiltered) {
      this.ensureSearchIndex();
      const scores = this.searchIndex.scores(qTokens, n);
      const ranked: MemorySearchHit[] = [];
      for (let i = 0; i < pool.length; i++) if (scores[i]! > 0) ranked.push({ event: pool[i]!, score: scores[i]! });
      return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
    }
    const df = new Map<string, number>();
    const docTokens = pool.map((e) => {
      const toks = tokensForEvent(e);
      for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
      return toks;
    });

    const hits = pool.map((event, i) => {
      const toks = docTokens[i] ?? [];
      const tf = new Map<string, number>();
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      let score = 0;
      for (const q of qTokens) {
        const f = tf.get(q) ?? 0;
        if (!f) continue;
        score += (f / (f + 1.2)) * Math.log(1 + n / (df.get(q) ?? 1));
      }
      return { event, score };
    });

    return hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  }

  private reloadFromDisk(): void {
    this.resetIndexes();
    if (this.log) {
      this.legacySeen = this.legacyStamp();
      if (existsSync(this.file)) this.loadLegacy();
      const view = readSessionRecordsFrom<Partial<MemoryEvent>>(this.log.path, "memory", 0);
      for (const row of view.records) {
        try { this.addEvent(normalizeEvent(row.data)); } catch { }
      }
      this.logConsumed = view.total;
      this.logGeneration = view.generation;
      return;
    }
    if (!existsSync(this.file)) {
      return;
    }
    this.loadLegacy();
  }

  private loadLegacy(): void {
    const raw = readFileSync(this.file, "utf8");
    const lines = raw.split("\n");
    this.partialLine = raw.endsWith("\n") ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        this.addEvent(normalizeEvent(JSON.parse(line) as Partial<MemoryEvent>));
      } catch {
      }
    }
    this.loadedBytes = Buffer.byteLength(raw, "utf8");
  }

  private reloadTailFromDisk(): void {
    if (this.log) {
      this.reloadLogTail(this.log);
      return;
    }
    if (!existsSync(this.file)) {
      if (this.loadedBytes || this.events.length) this.resetIndexes();
      return;
    }
    const size = statSync(this.file).size;
    if (size < this.loadedBytes) {
      this.reloadFromDisk();
      return;
    }
    if (size === this.loadedBytes) return;
    const length = size - this.loadedBytes;
    const buffer = Buffer.allocUnsafe(length);
    const fd = openSync(this.file, "r");
    let read = 0;
    try {
      while (read < length) {
        const n = readSync(fd, buffer, read, length - read, this.loadedBytes + read);
        if (n <= 0) break;
        read += n;
      }
    } finally {
      closeSync(fd);
    }
    this.loadedBytes += read;
    const combined = this.partialLine + buffer.subarray(0, read).toString("utf8");
    const lines = combined.split("\n");
    this.partialLine = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = normalizeEvent(JSON.parse(line) as Partial<MemoryEvent>);
        if (!this.ids.has(event.id.toUpperCase())) this.addEvent(event);
      } catch {
      }
    }
  }

  private resetIndexes(): void {
    this.events = [];
    this.ids.clear();
    this.maxNumericId = 0;
    this.loadedBytes = 0;
    this.partialLine = "";
    this.searchIndex.clear();
  }

  private addEvent(event: MemoryEvent): void {
    const key = event.id.toUpperCase();
    if (this.ids.has(key)) return;
    this.ids.add(key);
    const numeric = /^E(\d+)$/i.exec(event.id)?.[1];
    if (numeric) this.maxNumericId = Math.max(this.maxNumericId, Number(numeric));
    this.events.push(event);
  }

  private ensureSearchIndex(): void {
    for (let i = this.searchIndex.size; i < this.events.length; i++) this.searchIndex.add(tokensForEvent(this.events[i]!));
  }
}

export function memoryEventTokens(event: MemoryEvent): string[] {
  return tokensForEvent(event);
}

export function memoryQueryTokens(query: string): string[] {
  return distinctNonEmpty(memoryTerms(query));
}

export function normalizeMemoryEvent(raw: Partial<MemoryEvent>): MemoryEvent {
  return normalizeEvent(raw);
}

function tokensForEvent(event: MemoryEvent): string[] {
  return memoryTerms(`${event.terms.join(" ")} ${event.subject} ${event.summary} ${event.body}`);
}

function normalizeEvent(raw: Partial<MemoryEvent>): MemoryEvent {
  return {
    id: stringValue(raw.id, "E?"),
    type: stringValue(raw.type, "memory.unknown"),
    domain: stringValue(raw.domain, "system"),
    subject: stringValue(raw.subject, ""),
    summary: stringValue(raw.summary, ""),
    body: stringValue(raw.body, ""),
    terms: Array.isArray(raw.terms) ? cleanMemoryTerms(raw.terms.map(String)) : [],
    links: Array.isArray(raw.links) ? raw.links.map(normalizeLink).filter((l) => l.target) : [],
    payload: isRecord(raw.payload) ? raw.payload : {},
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : 0,
  };
}

function normalizeLink(raw: unknown): MemoryLink {
  const r = isRecord(raw) ? raw : {};
  const domain = stringValue(r["domain"], "");
  return {
    rel: stringValue(r["rel"], "related"),
    target: stringValue(r["target"], ""),
    ...(domain ? { domain } : {}),
  };
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function cleanMemoryTerms(values: readonly string[]): string[] {
  return distinctNonEmpty(values.map((t) => t.trim().toLowerCase()).filter((t) => t.length >= 2 && !STOP.has(t)));
}

const STOP = new Set([
  "the", "and", "for", "this", "that", "with", "from", "into", "you", "are",
  "il", "lo", "la", "le", "gli", "un", "uno", "una", "di", "da", "in", "su",
  "al", "alla", "del", "della", "dei", "degli", "delle", "che", "con", "per",
]);

function memoryTerms(text: string): string[] {
  return asciiTerms(text, STOP);
}
