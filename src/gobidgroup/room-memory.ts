import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Message, ImagePart } from "../core/types.js";
import { createHash } from "node:crypto";
import { sanitizeText } from "../core/text-sanitize.js";
import { MemoryStore } from "./memory-store.js";
import {
  STOP,
  tokenize,
  buildSynonyms,
  expandQuery,
  bm25Score,
  type SynonymIndex,
  type IndexedDoc,
} from "./lexical-search.js";
import { withLockSync } from "./file-lock.js";
import { plainScope, sessionArtifactDir, legacyArtifactDir } from "../core/session-layout.js";
import { appendSessionRecords, migrateLegacyFile, parseJsonLines, readSessionRecords, sessionLogFile } from "../core/session-log.js";
import {
  RoomGraph,
  clusterByAffinity,
  clusterLabel,
  roomEdges,
  topTerms,
  type RoomEdge,
  type RoomNeighbor,
} from "./room-graph.js";


export interface RoomAttachment {
  readonly id: string;
  readonly mime: string;
  readonly source?: string;
  readonly bytes: number;
}
const pendingMedia = new WeakMap<RoomRecord, readonly ImagePart[]>();
const validImage = (image: ImagePart): boolean => /^image\/(png|jpeg|webp|gif)$/.test(image.mime)
  && image.data.length > 0 && image.data.length <= 28_000_000 && /^[A-Za-z0-9+/=\s]+$/.test(image.data);
const attachmentId = (image: ImagePart): string => createHash('sha256').update(image.mime).update(image.data).digest('hex');

export interface RoomRecord {
  readonly attachments?: readonly RoomAttachment[];
  readonly room: string;
  readonly level: number;
  readonly title: string;
  readonly terms: readonly string[];
  readonly body: string;
  readonly children: readonly string[];
  readonly parent: string | null;
  readonly createdAt: number;
  readonly edges?: readonly RoomEdge[];
}

export interface RoomSearchHit {
  readonly record: RoomRecord;
  readonly score: number;
  readonly viaGraph?: boolean;
  readonly via?: readonly string[];
}

const GRAPH_HOP_WEIGHT = 0.68;

export const DEFAULT_FANOUT = 8;
const MAX_BODY = 4_000;

export const DEFAULT_RECENT_KEEP = 2;

export class RoomMemory {
  private records: RoomRecord[] = [];
  private synonyms: SynonymIndex = buildSynonyms();
  private tokenCache = new Map<string, string[]>();
  private graphCache: { readonly size: number; readonly graph: RoomGraph } | null = null;

  private readonly recentKeep: number;
  private memoryStore?: MemoryStore;
  private get memory(): MemoryStore { return this.memoryStore ??= this.openMemory(); }

  private readonly log: { readonly sessionDir: string; readonly scope: string; readonly path: string } | null;
  private persisted = new WeakSet<RoomRecord>();

  private constructor(
    private readonly file: string,
    private readonly fanout: number,
    private readonly openMemory: () => MemoryStore,
    private readonly sessionDir = dirname(file),
    private readonly scopeId = "",
  ) {
    this.recentKeep = Math.max(0, Math.min(this.fanout - 1, DEFAULT_RECENT_KEEP));
    const scope = scopeId ? plainScope(scopeId) : null;
    this.log = scope ? { sessionDir, scope, path: sessionLogFile(sessionDir, scope) } : null;
  }

  private get target(): string {
    return this.log?.path ?? this.file;
  }

  private readRecords(): RoomRecord[] {
    const out: RoomRecord[] = [];
    if (existsSync(this.file)) {
      for (const line of readFileSync(this.file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try {
          out.push(normalize(JSON.parse(line) as Partial<RoomRecord>));
        } catch {
        }
      }
    }
    if (this.log) {
      const index = new Map(out.map((record, i) => [record.room, i]));
      for (const row of mergeRoomRows(this.log.path)) {
        for (const raw of row.records) {
          try {
            const record = normalize(raw);
            const at = index.get(record.room);
            if (at === undefined) { index.set(record.room, out.length); out.push(record); }
            else if (row.type === "rooms") out[at] = record;
          } catch { }
        }
      }
    }
    for (const record of out) this.persisted.add(record);
    return out;
  }

  private migrateLegacy(): void {
    if (!this.log || !existsSync(this.file)) return;
    migrateLegacyFile(this.log.sessionDir, this.log.scope, "rooms", this.file,
      (raw) => parseJsonLines(raw).map((data) => ({ type: "room" as const, data })));
  }

  private writeRows(rows: readonly ({ readonly type: "room"; readonly data: RoomRecord } | { readonly type: "rooms"; readonly data: readonly RoomRecord[] })[]): void {
    if (!this.log) throw new Error("room-memory: scrittura sul file unico senza scope di sessione");
    appendSessionRecords(this.log.sessionDir, this.log.scope, rows);
  }

  private attachmentDirs(): string[] {
    if (!this.scopeId) return [this.file + '.attachments'];
    const current = sessionArtifactDir(this.sessionDir, this.scopeId, "attachments");
    const legacy = legacyArtifactDir(this.sessionDir, this.scopeId, "attachments");
    return current === legacy ? [current] : [current, legacy];
  }

  withSynonyms(groups: readonly (readonly string[])[]): this {
    this.synonyms = buildSynonyms(groups);
    return this;
  }

  private tokensFor(record: RoomRecord): string[] {
    const hit = this.tokenCache.get(record.room);
    if (hit) return hit;
    const tokens = tokenize(`${record.terms.join(" ")} ${record.title} ${record.body}`);
    this.tokenCache.set(record.room, tokens);
    return tokens;
  }

  private indexedDocs(): readonly IndexedDoc<RoomRecord>[] {
    return this.records.map((record) => ({ ref: record, tokens: this.tokensFor(record) }));
  }

  static open(sessionDir: string, sessionId: string, fanout = DEFAULT_FANOUT): RoomMemory {
    const file = join(sessionDir, `${sessionId}.rooms.jsonl`);
    const mem = new RoomMemory(file, Math.max(2, fanout), () => MemoryStore.open(sessionDir, sessionId), sessionDir, sessionId);
    mem.records.push(...mem.readRecords());
    return mem;
  }

  private persistMedia(record: RoomRecord): void {
    const media = pendingMedia.get(record) || [];
    if (!media.length) return;
    const dir = this.attachmentDirs()[0]!;
    mkdirSync(dir, { recursive: true });
    for (const image of media) writeFileSync(join(dir, attachmentId(image) + '.json'), JSON.stringify(image), { encoding: 'utf8', mode: 0o600 });
    pendingMedia.delete(record);
  }

  attachmentMedia(rooms: readonly string[]): readonly ImagePart[] {
    const allowed = this.expandRooms(rooms).flatMap(record => record.attachments || []);
    const out: ImagePart[] = [];
    for (const ref of allowed.slice(0, 8)) {
      if (!/^[a-f0-9]{64}$/.test(ref.id)) continue;
      for (const dir of this.attachmentDirs()) {
        try {
          const image = JSON.parse(readFileSync(join(dir, ref.id + '.json'), 'utf8')) as ImagePart;
          if (validImage(image) && attachmentId(image) === ref.id) { out.push(image); break; }
        } catch { }
      }
    }
    return out;
  }

  count(): number {
    return this.records.length;
  }

  all(): readonly RoomRecord[] {
    return this.records;
  }

  frontier(): readonly RoomRecord[] {
    return this.records.filter((r) => r.parent === null).slice().sort((a, b) => a.createdAt - b.createdAt);
  }

  nextId(level: number, ns?: string): string {
    const prefix = `${ns ? `${ns}-` : ""}${levelPrefix(level)}`;
    const n = this.records.filter((r) => r.level === level && r.room.startsWith(prefix)).length + 1;
    return `${prefix}${n}`;
  }

  nextRoomId(ns?: string): string {
    return this.nextId(0, ns);
  }

  append(record: RoomRecord): void {
    this.persistMedia(record);
    this.records.push(record);
    mkdirSync(dirname(this.file), { recursive: true });
    withLockSync(this.target, () => {
      if (!this.log) {
        appendFileSync(this.file, JSON.stringify(record) + "\n", "utf8");
        return;
      }
      this.migrateLegacy();
      this.writeRows([{ type: "room", data: record }]);
      this.persisted.add(record);
    });
    this.memory.append(roomEvent("room.closed", record));
  }

  filePath(): string {
    return this.target;
  }

  reloadFromDisk(): void {
    this.tokenCache.clear();
    this.graphCache = null;
    this.records = this.readRecords();
  }

  appendRoomNamespaced(
    build: (id: string) => RoomRecord,
    ns: string | undefined,
  ): RoomRecord {
    mkdirSync(dirname(this.file), { recursive: true });
    const record = withLockSync(this.target, () => {
      this.migrateLegacy();
      this.reloadFromDisk();
      const id = this.nextRoomId(ns);
      const rec = build(id);
      this.persistMedia(rec);
      this.records.push(rec);
      if (this.log) this.writeRows([{ type: "room", data: rec }]);
      else appendFileSync(this.file, JSON.stringify(rec) + "\n", "utf8");
      this.persisted.add(rec);
      return rec;
    });
    this.memory.append(roomEvent("room.closed", record));
    return record;
  }

  rollup(now: number): boolean {
    let changed = false;
    let level = 0;
    const maxLevel = () => this.records.reduce((m, r) => Math.max(m, r.level), 0);
    while (level <= maxLevel()) {
      for (;;) {
        const front = this.frontier().filter((r) => r.level === level);
        const keep = level === 0 ? this.recentKeep : 0;
        const eligible = keep > 0 ? front.slice(0, Math.max(0, front.length - keep)) : front;
        if (eligible.length < this.fanout) break;
        const groups = clusterByAffinity(eligible, this.fanout);
        if (!groups.length) break;
        for (const group of groups) {
          const parent = formatRollupRecord(this.nextId(level + 1), level + 1, group, now);
          this.records.push(parent);
          this.memory.append(roomEvent("rollup.created", parent, group));
          for (const child of group) this.setParent(child.room, parent.room);
          changed = true;
        }
      }
      level += 1;
    }
    if (changed) this.persistAll();
    return changed;
  }

  byRooms(ids: readonly string[]): readonly RoomRecord[] {
    const want = new Set(ids.map((id) => id.toUpperCase()));
    return this.records.filter((r) => want.has(r.room.toUpperCase()));
  }

  expandRooms(ids: readonly string[]): readonly RoomRecord[] {
    const out: RoomRecord[] = [];
    const seen = new Set<string>();
    const byId = new Map(this.records.map((r) => [r.room.toUpperCase(), r]));
    const visit = (record: RoomRecord): void => {
      const key = record.room.toUpperCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(record);
      for (const childId of record.children) {
        const child = byId.get(childId.toUpperCase());
        if (child) visit(child);
      }
    };
    for (const record of this.byRooms(ids)) visit(record);
    return out;
  }

  search(query: string, limit = 5): readonly RoomSearchHit[] {
    const qTokens = unique(tokenize(query));
    if (!qTokens.length) {
      return this.frontier().slice(-limit).reverse().map((record) => ({ record, score: 0 }));
    }
    const docs = this.indexedDocs();
    const weighted = expandQuery(qTokens, this.synonyms);
    const scored = bm25Score(docs, weighted);
    const minT = this.records.reduce((m, r) => Math.min(m, r.createdAt), Infinity);
    const maxT = this.records.reduce((m, r) => Math.max(m, r.createdAt), -Infinity);
    const span = maxT - minT || 1;
    const RECENCY_WEIGHT = 0.2;
    const pos = new Map(this.records.map((r, i) => [r.room, i]));
    return scored
      .filter((h) => h.score > 0)
      .map((h) => {
        const rank = (h.ref.createdAt - minT) / span;
        return { record: h.ref, score: h.score * (1 + RECENCY_WEIGHT * rank) };
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.record.createdAt - a.record.createdAt ||
          (pos.get(b.record.room) ?? 0) - (pos.get(a.record.room) ?? 0),
      )
      .slice(0, limit);
  }

  graph(): RoomGraph {
    const cached = this.graphCache;
    if (cached && cached.size === this.records.length) return cached.graph;
    const graph = RoomGraph.build(this.records);
    this.graphCache = { size: this.records.length, graph };
    return graph;
  }

  neighbors(room: string, limit = 8): readonly RoomNeighbor[] {
    return this.graph().neighbors(room, limit);
  }

  searchGraph(query: string, limit = 5): readonly RoomSearchHit[] {
    const direct = this.search(query, limit);
    if (!direct.length) return direct;
    const graph = this.graph();
    const byId = new Map(this.records.map((r) => [r.room, r]));
    const merged = new Map<string, RoomSearchHit>(direct.map((h) => [h.record.room, h]));
    const seeds = direct.filter((h) => h.record.level === 0).slice(0, 3);
    for (const seed of seeds) {
      for (const neighbor of graph.neighbors(seed.record.room, limit)) {
        if (merged.has(neighbor.room)) continue;
        const record = byId.get(neighbor.room);
        if (!record) continue;
        merged.set(neighbor.room, {
          record,
          score: seed.score * GRAPH_HOP_WEIGHT,
          viaGraph: true,
          via: neighbor.via,
        });
      }
    }
    return [...merged.values()]
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(Boolean(a.viaGraph)) - Number(Boolean(b.viaGraph)) ||
          b.record.createdAt - a.record.createdAt ||
          a.record.room.localeCompare(b.record.room),
      )
      .slice(0, limit);
  }

  indexBlock(): string {
    const front = this.frontier();
    if (!front.length) return "";
    const last = front.length - 1;
    const rows = front
      .map((r, i) => {
        const marker = i === last ? "   <- TURNO PIU' RECENTE" : "";
        return `${i + 1}. @${levelLabel(r.level)}[${r.room}]: "${escapeValue(r.title)}" · termini=${r.terms.slice(0, 8).join(",")}${r.attachments?.length ? ` · allegati=${r.attachments.length}; recall rooms=["${r.room}"] attachments=true` : ''}${marker}`;
      })
      .join("\n");
    return `ATTIVITA_ARCHIVIATE (ordine cronologico: prima le piu' vecchie, ultima la piu' recente)
Il lavoro precedente e' ARCHIVIATO fuori dal contesto vivo, in attivita raccolte
in gruppi e liste. Per recuperarne il dettaglio usa il tool "recall" (per query
o per id, anche scendendo da un gruppo alle sue attivita) invece di chiedere di
ripetere: il contesto resta compatto.
Per RIPRENDERE il lavoro appena svolto parti dalla voce piu' in basso (il turno
piu' recente, marcato), NON da quelle sopra: quelle sono turni gia' conclusi.

${rows}

OUTPUT: contesto compatto; dettaglio recuperabile a ogni livello via recall.`;
  }

  private setParent(childId: string, parentId: string): void {
    const i = this.records.findIndex((r) => r.room === childId);
    if (i >= 0) this.records[i] = { ...(this.records[i] as RoomRecord), parent: parentId };
  }

  private persistAll(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    withLockSync(this.target, () => {
      if (!this.log) {
        writeFileSync(this.file, this.records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
        return;
      }
      this.migrateLegacy();
      const delta = this.records.filter((record) => !this.persisted.has(record));
      if (delta.length) this.writeRows([{ type: "rooms", data: delta }]);
      for (const record of delta) this.persisted.add(record);
    });
  }
}

function roomEvent(type: "room.closed" | "rollup.created", record: RoomRecord, children: readonly RoomRecord[] = []) {
  return {
    type,
    domain: "rooms",
    subject: record.room,
    summary: record.title,
    body: record.body,
    terms: record.terms,
    links: children.map((child) => ({ rel: "contains", target: child.room, domain: "rooms" })),
    payload: { room: record },
    createdAt: record.createdAt,
  };
}

export function formatRoomRecord(room: string, messages: readonly Message[], createdAt: number): RoomRecord {
  const media = messages.filter(message => message.role === 'user').flatMap(message => message.content.filter((part): part is ImagePart => part.type === 'image')).filter(validImage).slice(0, 8);
  const attachments = media.map(image => ({ id: attachmentId(image), mime: image.mime, bytes: Math.floor(image.data.length * 0.75), ...(image.source ? {source: image.source} : {}) }));
  const output = lastAssistantText(messages);
  const title = describedTitle(roomTitle(messages), output);
  const tools = collectToolCalls(messages);
  const files = collectFiles(messages);
  const terms = cleanTerms([
    ...tokenize(title).slice(0, 6),
    ...tools.map((t) => t.name),
    ...files.map((f) => baseName(f)),
  ]).slice(0, 12);

  const def = [
    `@goal[${room}]: "${escapeValue(title)}"`,
    ...attachments.map(att => `@attachment[${att.id}]: ${att.mime}, source=${escapeValue(att.source || 'immagine')}; recall rooms=["${room}"] attachments=true`),
    ...tools.slice(0, 12).map((t, i) => `@tool[${room}.${i + 1}]: ${t.name}(${escapeValue(t.arg)}) -> ${escapeValue(t.result)}`),
    ...files.slice(0, 12).map((f, i) => `@file[${room}.${i + 1}]: ${escapeValue(f)}`),
  ].join("\n");

  const rel = tools.length
    ? `@R: ${room} -> ${tools.slice(0, 8).map((t) => t.name).join(" -> ")}`
    : `@R: ${room} -> nessuno_strumento`;

  const edges = roomEdges(files, tools.map((t) => t.name));

  const body = clampBody(`INDICE
${numberedIndex(terms)}

DEFINIZIONI
${def}

RELAZIONI
${rel}

OUTPUT: ${escapeValue(output) || "(nessun output testuale)"}`);

  const record: RoomRecord = { room, level: 0, title, terms, body, children: [], parent: null, createdAt, edges, ...(attachments.length ? { attachments } : {}) };
  if (media.length) pendingMedia.set(record, media);
  return record;
}

export function formatRollupRecord(
  id: string,
  level: number,
  children: readonly RoomRecord[],
  createdAt: number,
): RoomRecord {
  const label = levelLabel(level);
  const childLabel = levelLabel(level - 1);
  const childCountLabel = level === 1 ? "attivita" : level === 2 ? "gruppi" : "liste";
  const recurring = topTerms(children, 16);
  const terms = cleanTerms(recurring.length ? recurring : children.flatMap((c) => c.terms)).slice(0, 16);
  const title = children.length > 1
    ? `${clusterLabel(children)} · ${children.length} ${childCountLabel}`.slice(0, 160)
    : oneLine(children[0]?.title ?? "").slice(0, 120);
  const rows = children
    .map((c) => `@${childLabel}[${c.room}]: "${escapeValue(c.title)}" · termini=${c.terms.slice(0, 8).join(",")}`)
    .join("\n");
  const body = clampBody(`RIEPILOGO_${label.toUpperCase()} ${id}
Elementi archiviati: ${children.length}. Per il dettaglio
di un figlio usa recall(rooms:["${children[0]?.room ?? ""}", ...]) o una query.

INDICE
${numberedIndex(terms)}

${cap(childLabel)}
${rows}

OUTPUT: riepilogo delle attivita; apri i dettagli col tool recall.`);

  return {
    room: id,
    level,
    title: title || cap(label),
    terms,
    body,
    children: children.map((c) => c.room),
    attachments: children.flatMap(c => c.attachments || []),
    parent: null,
    createdAt: children.reduce((max, c) => Math.max(max, c.createdAt), 0) || createdAt,
  };
}


function levelPrefix(level: number): string {
  if (level === 0) return "R";
  if (level === 1) return "C";
  if (level === 2) return "K";
  return `L${level}`;
}

function levelLabel(level: number): string {
  if (level <= 0) return "attivita";
  if (level === 1) return "gruppo";
  if (level === 2) return "lista";
  return `raccolta${level}`;
}

function cap(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

function numberedIndex(terms: readonly string[]): string {
  if (!terms.length) return "1 = (nessun termine)";
  return terms.map((t, i) => `${i + 1} = ${t}`).join("\n");
}

function normalize(raw: Partial<RoomRecord>): RoomRecord {
  const body = currentMemoryLabels(raw.body ?? "");
  const title = raw.title ?? "";
  return {
    room: raw.room ?? "R?",
    level: typeof raw.level === "number" ? raw.level : 0,
    title: body === raw.body ? title : title.replace(/( · \d+) (stanza|castello|regno)$/,
      (_, count: string, label: string) => `${count} ${label === "stanza" ? "attivita" : label === "castello" ? "gruppi" : "liste"}`),
    terms: Array.isArray(raw.terms) ? raw.terms : [],
    body,
    children: Array.isArray(raw.children) ? raw.children : [],
    parent: raw.parent ?? null,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : 0,
    ...(Array.isArray(raw.edges) ? { edges: raw.edges.filter(isRoomEdge) } : {}),
    ...(Array.isArray(raw.attachments) ? { attachments: raw.attachments.filter(att => att && /^[a-f0-9]{64}$/.test(att.id)) } : {}),
  };
}

function currentMemoryLabels(body: string): string {
  if (!/^INDICE_(?:CASTELLO|REGNO|LIVELLO\d+) \S+\r?\n/.test(body)) return body;
  const labels: Record<string, string> = { stanza: "attivita", castello: "gruppo", regno: "lista" };
  return body
    .replace(/^INDICE_(CASTELLO|REGNO|LIVELLO\d+)/, (_, label: string) =>
      `RIEPILOGO_${(labels[label.toLowerCase()] ?? label.replace("LIVELLO", "RACCOLTA")).toUpperCase()}`)
    .replace(/^(?:Castello|Regno|Livello\d+) chiuso: (\d+) \w+ archiviati\./m, "Elementi archiviati: $1.")
    .replace(/^@(stanza|castello|regno)(?=\[)/gm, (_, label: string) => `@${labels[label]}`)
    .replace(/^(Stanza|Castello|Regno)\r?$/gm, (_, label: string) => cap(labels[label.toLowerCase()]!))
    .replace(/^OUTPUT: indice del (?:castello|regno|livello\d+);.*$/m,
      "OUTPUT: riepilogo delle attivita; apri i dettagli col tool recall.");
}

function isRoomEdge(value: unknown): value is RoomEdge {
  const edge = value as Partial<RoomEdge> | null;
  return Boolean(edge && typeof edge.target === "string" && edge.target && (edge.kind === "file" || edge.kind === "tool"));
}


function describedTitle(title: string, output: string): string {
  if (title.split(/\s+/).filter(Boolean).length > 2 || title.includes(": ")) return title;
  const first = (oneLine(output).replace(/[*`_#]/g, "").split(/(?<=[.!?:])\s/)[0] ?? "").replace(/[.:]$/, "").trim();
  if (!first || first === title || first.startsWith("(nessun output")) return title;
  return `${title}: ${first}`.slice(0, 160);
}

export function roomDisplayTitle(record: Pick<RoomRecord, "title" | "body" | "level">): string {
  if (record.level > 0) return record.title;
  return describedTitle(record.title, /(?:^|\n)OUTPUT: ([^\n]*)/.exec(record.body)?.[1] ?? "");
}

function roomTitle(messages: readonly Message[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  const text = firstUser ? messageText(firstUser) : "";
  const objective = /OBIETTIVO_(?:ATTIVITA|CASTELLO)\s*\n([\s\S]*)$/.exec(text);
  if (objective?.[1]?.trim()) return oneLine(objective[1]).slice(0, 160);
  const input = /INPUT_UTENTE\n([\s\S]*)$/.exec(text);
  if (input?.[1]?.trim()) return oneLine(input[1]).slice(0, 160);
  const goal = /GOAL:\s*(.+)/.exec(text);
  if (goal?.[1]) return oneLine(goal[1]).slice(0, 160);
  return oneLine(text).slice(0, 160) || "attivita";
}

interface ToolUse {
  readonly name: string;
  readonly arg: string;
  readonly result: string;
}

function collectToolCalls(messages: readonly Message[]): readonly ToolUse[] {
  const calls = new Map<string, { name: string; arg: string }>();
  const out: ToolUse[] = [];
  for (const m of messages) {
    for (const part of m.content) {
      if (part.type === "tool_call") {
        calls.set(part.id, { name: part.name, arg: firstArg(part.input) });
      }
      if (part.type === "tool_result") {
        const call = calls.get(part.callId);
        if (call) out.push({ name: call.name, arg: call.arg, result: firstLine(part.output).slice(0, 100) });
      }
    }
  }
  for (const [, c] of calls) {
    if (!out.some((o) => o.name === c.name && o.arg === c.arg)) out.push({ name: c.name, arg: c.arg, result: "" });
  }
  return out;
}

function collectFiles(messages: readonly Message[]): readonly string[] {
  const files = new Set<string>();
  for (const m of messages) {
    for (const part of m.content) {
      if (part.type === "tool_call") {
        const p = part.input["path"];
        if (typeof p === "string" && p && !/^\.\/?$/.test(p.trim())) files.add(p);
      }
    }
  }
  return [...files];
}

function lastAssistantText(messages: readonly Message[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m?.role === "assistant") {
      const text = m.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join(" ");
      if (text.trim()) return oneLine(text).slice(0, 400);
    }
  }
  return "";
}

function firstArg(input: Readonly<Record<string, unknown>>): string {
  const path = input["path"];
  if (typeof path === "string") return path;
  const cmd = input["command"];
  if (typeof cmd === "string") return cmd.slice(0, 60);
  const keys = Object.keys(input);
  if (!keys.length) return "";
  const v = input[keys[0] as string];
  return typeof v === "string" ? v.slice(0, 60) : JSON.stringify(v).slice(0, 60);
}


function messageText(message: Message): string {
  return message.content
    .map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "tool_call") return `${part.name} ${JSON.stringify(part.input)}`;
      if (part.type === "image") return `[immagine ${part.mime}]`;
      if (part.type === "attachment") return `[${part.kind} ${part.mime} ${part.filename??""}]`;
      return part.output;
    })
    .join("\n");
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function cleanTerms(values: readonly string[]): string[] {
  return [...new Set(
    values
      .map((t) => t.trim().toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ""))
      .filter((t) => t.length >= 2 && /[a-z]/.test(t) && !STOP.has(t)),
  )];
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

function firstLine(s: string): string {
  return (s.split("\n")[0] ?? "").trim();
}

function oneLine(value: string): string {
  return sanitizeText(value).replace(/\s+/g, " ").trim();
}

function escapeValue(value: string): string {
  return oneLine(value).replace(/"/g, "'");
}

function clampBody(s: string): string {
  return s.length > MAX_BODY ? s.slice(0, MAX_BODY) + "\n...[troncato]" : s;
}

function mergeRoomRows(path: string): readonly { readonly type: "room" | "rooms"; readonly records: readonly Partial<RoomRecord>[] }[] {
  const single = readSessionRecords<Partial<RoomRecord>>(path, "room").records
    .map((row) => ({ seq: row.seq ?? 0, type: "room" as const, records: [row.data] }));
  const batches = readSessionRecords<readonly Partial<RoomRecord>[]>(path, "rooms").records
    .map((row) => ({ seq: row.seq ?? 0, type: "rooms" as const, records: Array.isArray(row.data) ? row.data : [] }));
  return batches.length ? [...single, ...batches].sort((a, b) => a.seq - b.seq) : single;
}
