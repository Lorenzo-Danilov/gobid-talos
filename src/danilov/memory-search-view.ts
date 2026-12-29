import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { plainScope } from "../core/session-layout.js";
import { readSessionRecordsAt, readSessionRecordsFrom, sessionLogFile } from "../core/session-log.js";
import { MemorySearchIndex } from "./memory-search-index.js";
import {
  MemoryStore,
  memoryEventTokens,
  memoryQueryTokens,
  normalizeMemoryEvent,
  type MemoryEvent,
  type MemorySearchHit,
} from "./memory-store.js";

const MAX_VIEWS = 96;
const INDEX_BATCH = 2000;
const views = new Map<string, ScopeSearchView>();

interface DomainIndex {
  readonly index: MemorySearchIndex;
  readonly docs: number[];
}

class ScopeSearchView {
  private readonly index = new MemorySearchIndex();
  private readonly ids = new Map<string, number>();
  private legacy: MemoryEvent[] = [];
  private refs: number[] = [];
  private domains: string[] = [];
  private created: number[] = [];
  private eventIds: string[] = [];
  private readonly domainIndexes = new Map<string, DomainIndex>();
  private globalActive = false;
  private consumed = 0;
  private generation = 0;
  private legacyStamp = "";
  private built = false;

  constructor(private readonly legacyFile: string, private readonly logFile: string) {}

  search(query: string, limit: number): MemorySearchHit[] {
    this.sync();
    this.ensureGlobal(Number.POSITIVE_INFINITY);
    this.index.compact();
    const max = limit > 0 ? limit : 5;
    const qTokens = memoryQueryTokens(query);
    if (!qTokens.length) {
      const docs: number[] = [];
      for (let doc = this.refs.length - 1; doc >= 0 && docs.length < max; doc--) docs.push(doc);
      return this.events(docs).map((event) => ({ event, score: 0 }));
    }
    const scores = this.index.scores(qTokens, this.refs.length || 1);
    const ranked: number[] = [];
    for (let doc = 0; doc < this.refs.length; doc++) if (scores[doc]! > 0) ranked.push(doc);
    const top = ranked.sort((a, b) => scores[b]! - scores[a]!).slice(0, max);
    const events = this.events(top);
    return top.map((doc, i) => ({ event: events[i]!, score: scores[doc]! }));
  }

  count(): number {
    this.sync();
    return this.refs.length;
  }

  searchDomain(query: string, domain: string, limit: number): MemorySearchHit[] {
    this.sync();
    const max = limit > 0 ? limit : 5;
    const qTokens = memoryQueryTokens(query);
    if (!qTokens.length) {
      const pool: number[] = [];
      for (let doc = 0; doc < this.refs.length; doc++) if (this.domains[doc] === domain) pool.push(doc);
      const docs = pool.slice(-max).reverse();
      return this.events(docs).map((event) => ({ event, score: 0 }));
    }
    const { index, docs } = this.domainIndex(domain);
    index.compact();
    const scores = index.scores(qTokens, docs.length || 1);
    const ranked: number[] = [];
    for (let k = 0; k < docs.length; k++) if (scores[k]! > 0) ranked.push(k);
    const top = ranked.sort((a, b) => scores[b]! - scores[a]!).slice(0, max);
    const events = this.events(top.map((k) => docs[k]!));
    return top.map((k, i) => ({ event: events[i]!, score: scores[k]! }));
  }

  private domainIndex(domain: string): DomainIndex {
    const known = this.domainIndexes.get(domain);
    if (known) return known;
    const created: DomainIndex = { index: new MemorySearchIndex(), docs: [] };
    for (let doc = 0; doc < this.refs.length; doc++) if (this.domains[doc] === domain) created.docs.push(doc);
    for (let start = 0; start < created.docs.length; start += INDEX_BATCH) {
      for (const event of this.events(created.docs.slice(start, start + INDEX_BATCH))) created.index.add(memoryEventTokens(event));
    }
    this.domainIndexes.set(domain, created);
    return created;
  }

  private ensureGlobal(maxDocs: number): boolean {
    this.globalActive = true;
    const end = Math.min(this.refs.length, this.index.size + maxDocs);
    while (this.index.size < end) {
      const docs: number[] = [];
      for (let doc = this.index.size; doc < Math.min(end, this.index.size + INDEX_BATCH); doc++) docs.push(doc);
      for (const event of this.events(docs)) this.index.add(memoryEventTokens(event));
    }
    return this.index.size === this.refs.length;
  }

  recent(domains: readonly string[]): RecentMemoryDoc[] {
    this.sync();
    const docs: number[] = [];
    if (domains.length) {
      for (const domain of domains) for (let doc = 0; doc < this.refs.length; doc++) if (this.domains[doc] === domain) docs.push(doc);
    } else for (let doc = 0; doc < this.refs.length; doc++) docs.push(doc);
    return docs.map((doc) => ({ doc, createdAt: this.created[doc]!, id: this.eventIds[doc]! }));
  }

  load(docs: readonly number[]): MemoryEvent[] {
    return this.events(docs);
  }

  byId(id: string): MemoryEvent | undefined {
    this.sync();
    const doc = this.ids.get(id.toUpperCase());
    return doc === undefined ? undefined : this.events([doc])[0];
  }

  private stamp(): string {
    try { const stat = statSync(this.legacyFile); return `${stat.size}:${stat.mtimeMs}`; } catch { return "missing"; }
  }

  private sync(): void {
    if (!this.built) { this.rebuild(); return; }
    const view = readSessionRecordsFrom<Partial<MemoryEvent>>(this.logFile, "memory", this.consumed);
    if (view.generation !== this.generation || this.stamp() !== this.legacyStamp) { this.rebuild(); return; }
    this.addLogRows(view.records.map((row) => row.data), this.consumed);
    this.consumed = view.total;
  }

  private rebuild(): void {
    this.begin();
    const view = readSessionRecordsFrom<Partial<MemoryEvent>>(this.logFile, "memory", 0);
    if (view.generation !== this.generation) { this.rebuild(); return; }
    this.addLogRows(view.records.map((row) => row.data), 0);
    this.consumed = view.total;
  }

  private begin(): void {
    this.index.clear();
    this.domainIndexes.clear();
    this.ids.clear();
    this.legacy = [];
    this.refs = [];
    this.domains = [];
    this.created = [];
    this.eventIds = [];
    this.consumed = 0;
    this.legacyStamp = this.stamp();
    if (this.legacyStamp !== "missing") this.loadLegacy();
    this.generation = readSessionRecordsFrom(this.logFile, "memory", Number.MAX_SAFE_INTEGER).generation;
    this.built = true;
  }

  warm(maxRows: number): boolean {
    if (!this.built || this.stamp() !== this.legacyStamp) this.begin();
    if (!this.ensureGlobal(Math.max(1, maxRows))) return false;
    const view = readSessionRecordsFrom<Partial<MemoryEvent>>(this.logFile, "memory", this.consumed, this.consumed + Math.max(1, maxRows));
    if (view.generation !== this.generation) { this.begin(); return false; }
    this.addLogRows(view.records.map((row) => row.data), this.consumed);
    this.consumed += view.records.length;
    if (this.consumed < view.total) return false;
    this.index.compact();
    return true;
  }

  private loadLegacy(): void {
    const raw = readFileSync(this.legacyFile, "utf8");
    const lines = raw.split("\n");
    if (!raw.endsWith("\n")) lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = normalizeMemoryEvent(JSON.parse(line) as Partial<MemoryEvent>);
        if (!this.claim(event)) continue;
        this.legacy.push(event);
        this.refs.push(-this.legacy.length);
      } catch {
      }
    }
  }

  private addLogRows(rows: readonly Partial<MemoryEvent>[], first: number): void {
    rows.forEach((data, k) => {
      try {
        const event = normalizeMemoryEvent(data);
        if (this.claim(event)) this.refs.push(first + k);
      } catch {
      }
    });
  }

  private claim(event: MemoryEvent): boolean {
    const key = event.id.toUpperCase();
    if (this.ids.has(key)) return false;
    this.ids.set(key, this.refs.length);
    this.domains.push(event.domain);
    this.created.push(event.createdAt);
    this.eventIds.push(event.id);
    const doc = this.refs.length;
    const domainIndex = this.domainIndexes.get(event.domain);
    const indexGlobal = this.globalActive && this.index.size === doc;
    if (!domainIndex && !indexGlobal) return true;
    const tokens = memoryEventTokens(event);
    if (indexGlobal) this.index.add(tokens);
    if (domainIndex) { domainIndex.index.add(tokens); domainIndex.docs.push(doc); }
    return true;
  }

  private events(docs: readonly number[]): MemoryEvent[] {
    const logIndexes = docs.map((doc) => this.refs[doc]!).filter((ref) => ref >= 0).sort((a, b) => a - b);
    const rows = readSessionRecordsAt<Partial<MemoryEvent>>(this.logFile, "memory", logIndexes).records;
    const byIndex = new Map(logIndexes.map((ref, i) => [ref, rows[i]?.data] as const));
    return docs.map((doc) => {
      const ref = this.refs[doc]!;
      if (ref < 0) return this.legacy[-ref - 1]!;
      const data = byIndex.get(ref);
      if (data === undefined) throw new Error(`memoria non piu' leggibile: ${this.logFile}#${ref}`);
      return normalizeMemoryEvent(data);
    });
  }
}

function viewFor(sessionDir: string, scopeId: string, scope: string): { key: string; view: ScopeSearchView } {
  const key = `${sessionDir}\0${scopeId}`;
  let view = views.get(key);
  if (view) views.delete(key);
  else view = new ScopeSearchView(join(sessionDir, `${scopeId}.memory.events.jsonl`), sessionLogFile(sessionDir, scope));
  views.set(key, view);
  while (views.size > MAX_VIEWS) views.delete(views.keys().next().value!);
  return { key, view };
}

export function warmScopeMemories(sessionDir: string, scopeId: string, maxRows: number): boolean {
  const scope = plainScope(scopeId);
  if (!scope) return true;
  const { key, view } = viewFor(sessionDir, scopeId, scope);
  try {
    return view.warm(maxRows);
  } catch {
    views.delete(key);
    return true;
  }
}

export function searchScopeMemories(sessionDir: string, scopeId: string, query: string, limit: number): readonly MemorySearchHit[] {
  const scope = plainScope(scopeId);
  if (!scope) return MemoryStore.open(sessionDir, scopeId).search(query, { limit });
  const { key, view } = viewFor(sessionDir, scopeId, scope);
  try {
    return view.search(query, limit);
  } catch (error) {
    views.delete(key);
    throw error;
  }
}

export function readScopeMemory(sessionDir: string, scopeId: string, id: string): MemoryEvent | undefined {
  const scope = plainScope(scopeId);
  if (!scope) return MemoryStore.open(sessionDir, scopeId).byIds([id])[0];
  const { key, view } = viewFor(sessionDir, scopeId, scope);
  try {
    return view.byId(id);
  } catch (error) {
    views.delete(key);
    throw error;
  }
}

export interface RecentMemoryDoc {
  readonly doc: number;
  readonly createdAt: number;
  readonly id: string;
}

export interface ScopeRecall {
  count(): number;
  search(query: string, domain: string | undefined, limit: number): readonly MemorySearchHit[];
  recent(domains: readonly string[]): readonly RecentMemoryDoc[];
  load(docs: readonly number[]): readonly MemoryEvent[];
}

function storeRecall(store: MemoryStore): ScopeRecall {
  const all = store.all();
  return {
    count: () => store.count(),
    search: (query, domain, limit) => store.search(query, { ...(domain ? { domain: domain as MemoryEvent["domain"] } : {}), limit }),
    recent: (domains) => {
      const docs = domains.length
        ? domains.flatMap((domain) => all.flatMap((event, doc) => event.domain === domain ? [doc] : []))
        : all.map((_, doc) => doc);
      return docs.map((doc) => ({ doc, createdAt: all[doc]!.createdAt, id: all[doc]!.id }));
    },
    load: (docs) => docs.map((doc) => all[doc]!),
  };
}

function viewRecall(sessionDir: string, scopeId: string, scope: string): ScopeRecall | undefined {
  const { key, view } = viewFor(sessionDir, scopeId, scope);
  try {
    const count = view.count();
    return {
      count: () => count,
      search: (query, domain, limit) => domain === undefined ? view.search(query, limit) : view.searchDomain(query, domain, limit),
      recent: (domains) => view.recent(domains),
      load: (docs) => view.load(docs),
    };
  } catch {
    views.delete(key);
    return undefined;
  }
}

export function openScopeRecall(sessionDir: string, scopeId: string): ScopeRecall {
  const scope = plainScope(scopeId);
  return (scope && viewRecall(sessionDir, scopeId, scope)) || storeRecall(MemoryStore.open(sessionDir, scopeId));
}

export function clearMemorySearchViews(): void {
  views.clear();
}
