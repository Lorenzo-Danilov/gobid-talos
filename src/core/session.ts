import { currentMessage } from "./former-names.js";
import {hiddenConversationMessage,continuationSummary} from "./message-visibility.js";
import {
  appendFileSync,
  closeSync,
  existsSync,
  openSync,
  readSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { readFile as readFilePromise } from "node:fs/promises";
import { dirname, resolve, posix, win32 } from "node:path";
import { isInside } from "./path-inside.js";
import { randomUUID } from "node:crypto";
import type { Message } from "./types.js";
import { sessionTitle } from "./session-title.js";
import { storageHealth } from "./storage-health.js";
import { mutateConfigObject, readConfigObject } from "./config-storage.js";
import { joinedTextParts } from "./message-text.js";

function endsWithNewlineAt(file: string, size: number): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(1);
    return readSync(fd, buf, 0, 1, size - 1) < 1 || buf[0] === 0x0a;
  } catch {
    return true;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { }
  }
}

export const SESSION_ID_MAX_LENGTH = 200;

export class SessionIdError extends Error {
  constructor(id: string, reason: string) {
    super(`ID sessione non valido ${JSON.stringify(id)}: ${reason}`);
    this.name = "SessionIdError";
  }
}

export function validateSessionId(id: string): string {
  if (!id.length) throw new SessionIdError(id, "l'ID non puo' essere vuoto");
  if (id.length > SESSION_ID_MAX_LENGTH) {
    throw new SessionIdError(id, `massimo ${SESSION_ID_MAX_LENGTH} caratteri`);
  }
  if (id !== id.trim()) throw new SessionIdError(id, "niente spazi iniziali o finali");
  if (id === "." || id === "..") throw new SessionIdError(id, "'.' e '..' non sono ammessi");
  if (id.includes("/") || id.includes("\\")) {
    throw new SessionIdError(id, "i separatori di percorso '/' e '\\' non sono ammessi");
  }
  if (posix.isAbsolute(id) || win32.isAbsolute(id)) {
    throw new SessionIdError(id, "i percorsi assoluti non sono ammessi");
  }
  if (/[:*?"<>|\u0000-\u001f\u007f]/u.test(id)) {
    throw new SessionIdError(id, "contiene caratteri non validi per un nome file portabile");
  }
  if (/[. ]$/u.test(id)) {
    throw new SessionIdError(id, "un ID non puo' terminare con punto o spazio");
  }
  const firstComponent = id.split(".", 1)[0]!.toUpperCase();
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/u.test(firstComponent)) {
    throw new SessionIdError(id, "nome riservato dal filesystem Windows");
  }
  return id;
}

function assertContained(baseDir: string, target: string, id: string): void {
  if (!isInside(baseDir, target)) {
    throw new SessionIdError(id, "il file risolto uscirebbe dalla directory delle sessioni");
  }
}

export function sessionFilePath(baseDir: string, id: string): string {
  const sid = validateSessionId(id);
  const base = resolve(baseDir);
  const target = resolve(base, `${sid}.jsonl`);
  assertContained(base, target, sid);
  return target;
}

export function prepareSessionFile(baseDir: string, id: string): { readonly id: string; readonly file: string } {
  const sid = validateSessionId(id);
  const file = sessionFilePath(baseDir, sid);
  mkdirSync(resolve(baseDir), { recursive: true });
  const realBase = realpathSync(resolve(baseDir));
  const realParent = realpathSync(dirname(file));
  assertContained(realBase, realParent, sid);
  if (existsSync(file)) {
    if (lstatSync(file).isSymbolicLink()) {
      throw new SessionIdError(sid, "il file sessione non puo' essere un collegamento simbolico");
    }
    assertContained(realBase, realpathSync(file), sid);
  }
  return { id: sid, file };
}

export interface SessionSummary {
  readonly id: string;
  readonly name: string | null;
  readonly updatedAt: number;
  readonly messages: number;
  readonly preview: string;
  readonly archived?: boolean;
  readonly pinned?: boolean;
}

function goalPreview(history: readonly Message[]): string {
  for (const m of history) {
    if (m.role !== "user" || m.isMeta || m.origin?.kind === "plugin" || hiddenConversationMessage(m)) continue;
    const title = sessionTitle(joinedTextParts(m, " ").trim());
    if (title) return title;
  }
  return "";
}

const SIDECAR_JSONL = /\.(memory\.events|rooms|decisions|contracts|test-failures|kingdom\.bus)\.jsonl$/;

export function isInternalSessionId(id: string): boolean {
  return id.startsWith("kw-") || id.startsWith("rev-");
}

export function listSessions(baseDir: string, options: { includeArchived?: boolean } = {}): SessionSummary[] {
  if (!existsSync(baseDir)) return [];
  const out: SessionSummary[] = [], disk = new SummaryDisk(baseDir), seen = new Set<string>();
  for (const f of readdirSync(baseDir)) {
    if (!f.endsWith(".jsonl") || f.startsWith(".") || SIDECAR_JSONL.test(f)) continue;
    const id = f.replace(/\.jsonl$/, "");
    if (isInternalSessionId(id)) continue;
    seen.add(f);
    try {
      const summary = cachedSummary(baseDir, f, id, disk);
      if (!summary) continue;
      if (summary.archived && !options.includeArchived) continue;
      out.push(summary);
    } catch { }
  }
  disk.save(seen);
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function latestSessionId(baseDir: string): string | undefined {
  if (!existsSync(baseDir)) return undefined;
  const files: { f: string; id: string; mtimeMs: number }[] = [];
  for (const f of readdirSync(baseDir)) {
    if (!f.endsWith(".jsonl") || f.startsWith(".") || SIDECAR_JSONL.test(f)) continue;
    const id = f.replace(/\.jsonl$/, "");
    if (isInternalSessionId(id)) continue;
    try { files.push({ f, id, mtimeMs: statSync(resolve(baseDir, f)).mtimeMs }); } catch { }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  let best: SessionSummary | undefined;
  const disk = new SummaryDisk(baseDir);
  for (const { f, id, mtimeMs } of files) {
    if (best && mtimeMs < best.updatedAt) break;
    try {
      const summary = cachedSummary(baseDir, f, id, disk);
      if (!summary || summary.archived) continue;
      if (!best || summary.updatedAt > best.updatedAt) best = summary;
    } catch { }
  }
  disk.save();
  return best?.id;
}

const summaryCache = new Map<string, { size: number; mtimeMs: number; summary: SessionSummary | null }>();

export const SESSION_SUMMARIES_FILE = ".session-summaries.json";
export function clearSessionSummaryCache(): void { summaryCache.clear(); }
type SummaryRecord = { size: number; mtimeMs: number; summary: SessionSummary | null };
class SummaryDisk {
  private readonly file: string;
  private entries?: Record<string, SummaryRecord>;
  private readonly changed = new Map<string, SummaryRecord>();
  constructor(baseDir: string) { this.file = resolve(baseDir, SESSION_SUMMARIES_FILE); }
  get(fileName: string): SummaryRecord | undefined {
    if (!this.entries) {
      try { const raw = readConfigObject(this.file)["sessions"]; this.entries = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, SummaryRecord> : {}; }
      catch { this.entries = {}; }
    }
    const hit = this.entries[fileName];
    return hit && typeof hit.size === "number" && typeof hit.mtimeMs === "number" && (hit.summary === null || typeof hit.summary?.id === "string") ? hit : undefined;
  }
  set(fileName: string, record: SummaryRecord): void { this.changed.set(fileName, record); }
  save(present?: ReadonlySet<string>): void {
    const stale = present && this.entries ? Object.keys(this.entries).some(name => !present.has(name)) : false;
    if (!this.changed.size && !stale) return;
    try {
      mutateConfigObject(this.file, data => {
        const current = data["sessions"] && typeof data["sessions"] === "object" && !Array.isArray(data["sessions"]) ? data["sessions"] as Record<string, SummaryRecord> : {};
        const next: Record<string, SummaryRecord> = {};
        for (const [name, record] of Object.entries(current)) if (!present || present.has(name)) next[name] = record;
        for (const [name, record] of this.changed) next[name] = record;
        return { version: 1, sessions: next };
      });
    } catch { }
  }
}

function cachedSummary(baseDir: string, fileName: string, id: string, disk?: SummaryDisk): SessionSummary | null {
  const path = resolve(baseDir, fileName);
  const st = statSync(path);
  const hit = summaryCache.get(path);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.summary;
  const stored = disk?.get(fileName);
  if (stored && stored.size === st.size && stored.mtimeMs === st.mtimeMs && (stored.summary === null || stored.summary.id === id)) {
    summaryCache.set(path, stored);
    return stored.summary;
  }
  const s = Session.load(baseDir, id);
  const chain = s.nodeChain();
  const summary: SessionSummary | null = chain.length ? {
    id,
    name: s.name&&!continuationSummary(s.name)?s.name:null,
    updatedAt: chain[chain.length - 1]!.ts,
    messages: chain.length,
    preview: goalPreview(chain.map(node => node.message)),
    ...(s.archived ? { archived: true } : {}),
    ...(s.pinned ? { pinned: true } : {}),
  } : null;
  summaryCache.set(path, { size: st.size, mtimeMs: st.mtimeMs, summary });
  disk?.set(fileName, { size: st.size, mtimeMs: st.mtimeMs, summary });
  return summary;
}

export interface SessionNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly message: Message;
  readonly ts: number;
}

export interface CompactionEntry {
  readonly uuid?: string;
  readonly type: "compaction";
  readonly summary: string;
  readonly firstKeptId: string;
  readonly tokensBefore: number;
  readonly ts: number;
}

export interface MetaEntry {
  readonly type: "meta";
  readonly name: string | null;
  readonly headId?: string | null;
  readonly archived?: boolean;
  readonly pinned?: boolean;
  readonly label?: { readonly id: string; readonly text: string };
  readonly ts: number;
}

export type SessionEntry = SessionNode | CompactionEntry | MetaEntry;

const TYPED_ROW = /^\{"type":"(usage|timing|memory|room|rooms|context_frame|migration)"/;
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const TORN_LINE_MARKER = '{"type":"torn_line"}';

export function tornLinePrefix(file: string, size: number): string {
  return size > 0 && !endsWithNewlineAt(file, size) ? `\n${TORN_LINE_MARKER}\n` : "";
}

const NODE_ID_HEAD = /^\{"id":("(?:[^"\\]|\\.)*"),/;

function isSessionNode(value: unknown): value is SessionNode {
  if (!value || typeof value !== "object") return false;
  const node = value as Partial<SessionNode>;
  return typeof node.id === "string" && Boolean(node.message) && typeof node.message === "object";
}

let counter = 0;
function nodeId(): string {
  counter += 1;
  return `${Date.now().toString(36)}-${counter.toString(36)}`;
}

interface NodeLocation { readonly offset: number; readonly length: number }

const RELEASED_MESSAGE: Message = { role: "user", content: [{ type: "text", text: "[messaggio non piu' disponibile su disco]" }] };

class ColdNode implements SessionNode {
  private cached: WeakRef<Message> | undefined;
  constructor(
    readonly id: string,
    readonly parentId: string | null,
    readonly ts: number,
    private readonly read: (id: string) => Message,
  ) {}
  toJSON(): SessionNode { return { id: this.id, parentId: this.parentId, message: this.message, ts: this.ts }; }
  get message(): Message {
    const hit = this.cached?.deref();
    if (hit) return hit;
    const message = this.read(this.id);
    this.cached = new WeakRef(message);
    return message;
  }
}

export class Session {
  private readonly nodes = new Map<string, SessionNode>();
  private readonly locations = new Map<string, NodeLocation>();
  private lastWrite: NodeLocation | null = null;
  private knownEnd = -1;
  private brokenLine: { readonly error: unknown } | null = null;
  private readonly reader = (id: string): Message => this.readMessage(id);
  private headId: string | null = null;
  private compaction: CompactionEntry | null = null;
  private nameValue: string | null = null;
  private archivedValue = false;
  private pinnedValue = false;
  private readonly labelValues = new Map<string, string>();
  private historyCache: readonly Message[] | null = null;

  private constructor(
    readonly id: string,
    private readonly file: string,
  ) {}

  get directory(): string { return dirname(this.file); }

  static create(baseDir: string, id?: string): Session {
    const sid = id ?? `s-${Date.now().toString(36)}-${randomUUID()}`;
    const safe = prepareSessionFile(baseDir, sid);
    return new Session(safe.id, safe.file);
  }

  static load(baseDir: string, id: string, options: { cold?: boolean } = {}): Session {
    const safe = prepareSessionFile(baseDir, id);
    const s = new Session(safe.id, safe.file);
    if (existsSync(s.file)) {
      const raw = readFileSync(s.file);
      let position = 0;
      while (position <= raw.length) position = s.absorbLine(raw, position);
      s.settleBrokenLine(raw);
    }
    if (options.cold) s.cool();
    return s;
  }

  static async loadAsync(baseDir: string, id: string, options: { cold?: boolean; sliceMs?: number; signal?: AbortSignal } = {}): Promise<Session> {
    const safe = prepareSessionFile(baseDir, id);
    const s = new Session(safe.id, safe.file);
    const sliceMs = Math.max(1, options.sliceMs ?? 8);
    if (existsSync(s.file)) {
      const raw = await readFilePromise(s.file);
      let position = 0;
      while (position <= raw.length) {
        options.signal?.throwIfAborted();
        const sliceEnd = performance.now() + sliceMs;
        while (position <= raw.length && performance.now() < sliceEnd) position = s.absorbLine(raw, position);
        if (position <= raw.length) await new Promise<void>(resolve => setImmediate(resolve));
      }
      s.settleBrokenLine(raw);
    }
    if (options.cold) s.cool();
    return s;
  }

  private settleBrokenLine(raw: Buffer): void {
    if (this.brokenLine && raw[raw.length - 1] === 10) throw this.brokenLine.error;
    this.brokenLine = null;
  }

  private absorbLine(raw: Buffer, lineOffset: number): number {
    if (lineOffset === 0 && raw.subarray(0, UTF8_BOM.length).equals(UTF8_BOM)) return this.absorbLine(raw, UTF8_BOM.length);
    let end = raw.indexOf(10, lineOffset);
    if (end < 0) end = raw.length;
    const lineLength = end - lineOffset;
    const next = end + 1;
    const line = raw.toString("utf8", lineOffset, end);
    if (!line.trim()) return next;
    if (this.brokenLine && line !== TORN_LINE_MARKER) throw this.brokenLine.error;
    this.brokenLine = null;
    let parsed: SessionEntry;
    try { parsed = JSON.parse(line) as SessionEntry; }
    catch (error) {
      if (!TYPED_ROW.test(line)) this.brokenLine = { error };
      return next;
    }
    if (!parsed || typeof parsed !== "object") return next;
    if ((parsed as CompactionEntry).type === "compaction") {
      this.compaction = parsed as CompactionEntry;
      return next;
    }
    if ((parsed as MetaEntry).type === "meta") {
      const meta = parsed as MetaEntry;
      this.nameValue = meta.name;
      if (typeof meta.archived === "boolean") this.archivedValue = meta.archived;
      if (typeof meta.pinned === "boolean") this.pinnedValue = meta.pinned;
      if (meta.label && typeof meta.label.id === "string" && typeof meta.label.text === "string") this.labelValues.set(meta.label.id, meta.label.text);
      if (meta.headId === null || meta.headId && this.nodes.has(meta.headId)) this.headId = meta.headId;
      return next;
    }
    if (!isSessionNode(parsed)) return next;
    const node = { ...parsed, message: currentMessage(parsed.message) };
    this.nodes.set(node.id, node);
    this.locations.set(node.id, { offset: lineOffset, length: lineLength });
    this.headId = node.id;
    return next;
  }

  private readMessage(id: string): Message {
    const location = this.locations.get(id);
    const parse = (text: string): Message | null => {
      try { const node = JSON.parse(text) as SessionNode; return node.id === id && node.message ? currentMessage(node.message) : null; }
      catch { return null; }
    };
    if (location) {
      let fd: number | undefined;
      try {
        fd = openSync(this.file, "r");
        const buffer = Buffer.allocUnsafe(location.length);
        if (readSync(fd, buffer, 0, location.length, location.offset) === location.length) {
          const message = parse(buffer.toString("utf8"));
          if (message) return message;
        }
      } catch { }
      finally { if (fd !== undefined) try { closeSync(fd); } catch { } }
    }
    try {
      const raw = readFileSync(this.file);
      const relocated = new Set<string>();
      let found: Message | null = null;
      for (let start = 0; start < raw.length;) {
        let end = raw.indexOf(10, start);
        if (end < 0) end = raw.length;
        const head = NODE_ID_HEAD.exec(raw.toString("utf8", start, Math.min(end, start + 512)));
        if (head) {
          let lineId: string | null = null;
          try { lineId = JSON.parse(head[1]!) as string; } catch { }
          if (lineId && this.nodes.has(lineId) && !relocated.has(lineId)) {
            const message = lineId === id ? parse(raw.toString("utf8", start, end)) : null;
            if (lineId !== id || message) {
              relocated.add(lineId);
              this.locations.set(lineId, { offset: start, length: end - start });
              if (message) found = message;
            }
          }
        }
        start = end + 1;
      }
      if (found) return found;
    } catch { }
    return RELEASED_MESSAGE;
  }

  cool(options: { all?: boolean } = {}): number {
    const live = new Set<string>();
    if (!options.all) {
      let cur = this.headId;
      while (cur) {
        const node = this.nodes.get(cur);
        if (!node) break;
        live.add(cur);
        if (cur === this.compaction?.firstKeptId && node.parentId && this.nodes.has(node.parentId)) break;
        cur = node.parentId;
      }
    }
    let cooled = 0;
    for (const [id, node] of this.nodes) {
      if (node instanceof ColdNode || live.has(id) || !this.locations.has(id)) continue;
      this.nodes.set(id, new ColdNode(id, node.parentId, node.ts, this.reader));
      cooled++;
    }
    if (options.all) this.historyCache = null;
    return cooled;
  }

  get head(): string | null {
    return this.headId;
  }

  get name(): string | null {
    return this.nameValue;
  }

  private write(entry: SessionEntry): void {
    storageHealth.write({ directory: dirname(this.file), sessionId: this.id, kind: "transcript" }, () => {
      const line = JSON.stringify(entry) + "\n";
      let offset = -1;
      try { offset = statSync(this.file).size; } catch { if (!existsSync(this.file)) offset = 0; }
      const prefix = offset > 0 && offset !== this.knownEnd ? tornLinePrefix(this.file, offset) : "";
      appendFileSync(this.file, prefix + line, "utf8");
      this.knownEnd = offset >= 0 ? offset + Buffer.byteLength(prefix + line) : -1;
      if (offset >= 0) offset += prefix.length;
      this.lastWrite = offset >= 0 ? { offset, length: Buffer.byteLength(line) - 1 } : null;
    });
  }

  setName(name: string): void {
    const entry: MetaEntry = { type: "meta", name, ts: Date.now() };
    this.write(entry);
    this.nameValue = name;
  }

  get archived(): boolean { return this.archivedValue; }
  setArchived(value: boolean): void {
    this.write({ type: "meta", name: this.nameValue, archived: value, ts: Date.now() });
    this.archivedValue = value;
  }

  get pinned(): boolean { return this.pinnedValue; }
  setPinned(value: boolean): void {
    this.write({ type: "meta", name: this.nameValue, pinned: value, ts: Date.now() });
    this.pinnedValue = value;
  }

  label(id: string): string { return this.labelValues.get(id) ?? ""; }
  setLabel(id: string, value: string): void {
    const text = value.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 60);
    if (!this.nodes.has(id) || text === this.label(id)) return;
    this.write({ type: "meta", name: this.nameValue, label: { id, text }, ts: Date.now() });
    this.labelValues.set(id, text);
  }

  append(message: Message, id = nodeId()): SessionNode {
    if (!/^[A-Za-z0-9-]{1,100}$/.test(id) || this.nodes.has(id)) throw new Error("ID nodo sessione non valido o duplicato");
    const node: SessionNode = {
      id,
      parentId: this.headId,
      message,
      ts: Date.now(),
    };
    this.lastWrite = null;
    this.write(node);
    this.nodes.set(node.id, node);
    if (this.lastWrite) this.locations.set(node.id, this.lastWrite);
    this.headId = node.id;
    this.historyCache = null;
    return node;
  }

  checkout(id: string | null): boolean {
    if (id !== null && !this.nodes.has(id)) return false;
    this.write({ type: "meta", name: this.nameValue, headId: id, ts: Date.now() });
    this.headId = id;
    this.historyCache = null;
    return true;
  }

  release(): number { return this.cool({ all: true }); }

  get nodeCount(): number { return this.nodes.size; }

  nodeChain(firstId?: string): readonly SessionNode[] {
    const chain: SessionNode[] = [];
    let cur = this.headId;
    while (cur) {
      const node = this.nodes.get(cur);
      if (!node) break;
      chain.push(node);
      if (node.id === firstId) break;
      cur = node.parentId;
    }
    return chain.reverse();
  }

  historyIncomplete(): boolean {
    this.history();
    return this.brokenChain;
  }

  private brokenChain = false;

  history(): readonly Message[] {
    if (this.historyCache) return this.historyCache;
    const messages: Message[] = [];
    let cur = this.headId;
    this.brokenChain = false;
    while (cur) {
      const node = this.nodes.get(cur);
      if (!node) { this.brokenChain = true; break; }
      if(!node.message.notice)messages.push(node.message);
      if (node.id === this.compaction?.firstKeptId && node.parentId && this.nodes.has(node.parentId)) {
        messages.push({
          role: "user",
          content: [{ type: "text", text: `[Riepilogo del contesto precedente]\n\n${this.compaction.summary}` }],
        });
        break;
      }
      cur = node.parentId;
    }
    this.historyCache = Object.freeze(messages.reverse());
    return this.historyCache;
  }

  compact(summary: string, firstKeptId: string, tokensBefore: number, uuid?:string): void {
    const entry: CompactionEntry = {
      type: "compaction",
      ...(uuid?{uuid}:{}),
      summary,
      firstKeptId,
      tokensBefore,
      ts: Date.now(),
    };
    this.write(entry);
    this.compaction = entry;
    this.historyCache = null;
    this.cool();
  }

  get lastCompaction(): CompactionEntry | null {
    return this.compaction;
  }

  commonAncestor(aId: string, bId: string): string | null {
    const ancestors = new Set<string>();
    let cur: string | null = aId;
    while (cur) {
      ancestors.add(cur);
      cur = this.nodes.get(cur)?.parentId ?? null;
    }
    cur = bId;
    while (cur) {
      if (ancestors.has(cur)) return cur;
      cur = this.nodes.get(cur)?.parentId ?? null;
    }
    return null;
  }

  branchMessages(leafId: string, ancestorId: string | null): readonly Message[] {
    const out: Message[] = [];
    let cur: string | null = leafId;
    while (cur && cur !== ancestorId) {
      const node = this.nodes.get(cur);
      if (!node) break;
      out.push(node.message);
      cur = node.parentId;
    }
    return out.reverse();
  }

  tree(): readonly SessionNode[] {
    return [...this.nodes.values()].sort((a, b) => a.ts - b.ts);
  }
}
