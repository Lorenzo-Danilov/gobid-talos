import { createRequire } from "node:module";
import type { ContextCandidate } from "./context-candidate.js";
import { buildClusterIndex, centroid, clusterLabel, signature, MAX_LINK_DEGREE, type ClusterIndex } from "./context-cluster-build.js";
import { ContextSearchIndex } from "./context-search-index.js";
import { tokenize } from "./lexical-search.js";
import { activeCandidates } from "./supersession-graph.js";
import { fingerprint, idLikeWords } from "./candidate-fingerprint.js";

export interface Statement {
  run(...params: unknown[]): { lastInsertRowid: number | bigint; changes: number | bigint };
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
}
interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

export interface CapsuleSyncResult {
  readonly frame: "key" | "delta" | "none";
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
  readonly ms: number;
}

const VERSION = "2";
const TABLES = ["frames", "clusters", "cluster_terms", "subjects", "candidates", "edges", "pending", "clusters_fts", "candidates_fts"];
const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 3000;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -16000;
PRAGMA mmap_size = 268435456;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS frames (seq INTEGER PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL, candidates INTEGER NOT NULL, signature TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clusters (row INTEGER PRIMARY KEY, label TEXT NOT NULL, terms TEXT NOT NULL, size INTEGER NOT NULL, scopes INTEGER NOT NULL, last_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cluster_terms (term TEXT NOT NULL, cluster INTEGER NOT NULL, PRIMARY KEY (term, cluster)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS subjects (key TEXT PRIMARY KEY, cluster INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS candidates (row INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, cluster INTEGER NOT NULL, hash TEXT NOT NULL, tokens TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS candidates_cluster ON candidates (cluster, row);
CREATE TABLE IF NOT EXISTS edges (src INTEGER NOT NULL, dst INTEGER NOT NULL, weight REAL NOT NULL, PRIMARY KEY (src, dst)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS pending (target TEXT NOT NULL, src INTEGER NOT NULL, PRIMARY KEY (target, src)) WITHOUT ROWID;
CREATE VIRTUAL TABLE IF NOT EXISTS clusters_fts USING fts5 (text, tokenize = "unicode61 tokenchars '_'");
CREATE VIRTUAL TABLE IF NOT EXISTS candidates_fts USING fts5 (text, tokenize = "unicode61 tokenchars '_'");
CREATE VIRTUAL TABLE IF NOT EXISTS candidates_vocab USING fts5vocab (candidates_fts, 'row');
`;
const KEYFRAME_SHARE = 0.25;
const LINK_WEIGHT = 0.68;
const MENTION_WEIGHT = 0.52;
const MAX_SIZE = 64;
const SIGNATURE_TERMS = 6;

export function openMemoryCapsule(path: string): MemoryCapsule | undefined {
  let DatabaseSync: new (path: string) => Database;
  try {
    ({ DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Database });
  } catch { return undefined; }
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  const version = (db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as { value?: string } | undefined)?.value;
  if (version && version !== VERSION) db.exec(TABLES.map((table) => `DELETE FROM ${table};`).join(" "));
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('version', ?)").run(VERSION);
  return new MemoryCapsule(db);
}

export class MemoryCapsule {
  private readonly statements = new Map<string, Statement>();
  private known = new Map<string, { readonly row: number; readonly hash: string }>();
  private seenFrame = -1;
  private df: Map<string, number> | undefined;
  private lastTokens = new Map<string, readonly string[]>();
  private closed = false;

  constructor(private readonly db: Database) {}

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }

  sql(text: string): Statement {
    let statement = this.statements.get(text);
    if (!statement) { statement = this.db.prepare(text); this.statements.set(text, statement); }
    return statement;
  }

  signature(): string {
    return (this.sql("SELECT signature FROM frames ORDER BY seq DESC LIMIT 1").get() as { signature?: string } | undefined)?.signature ?? "";
  }

  frames(): number { return (this.sql("SELECT count(*) AS n FROM frames").get() as { n: number }).n; }

  count(): number { return (this.sql("SELECT count(*) AS n FROM candidates").get() as { n: number }).n; }

  sync(pool: readonly ContextCandidate[], signature: string, index?: ContextSearchIndex): CapsuleSyncResult {
    const started = performance.now();
    if (signature && signature === this.signature()) return { frame: "none", added: 0, changed: 0, removed: 0, ms: 0 };
    this.refreshKnown();
    const active = index ? index.candidates : activeCandidates(pool);
    const sameTokens = new Map<string, readonly string[]>();
    if (index) for (const doc of index.docs) sameTokens.set(doc.ref.id, doc.tokens);
    const hashes = new Map(active.map((candidate) => {
      const known = this.known.get(candidate.id);
      const tokens = sameTokens.get(candidate.id);
      return [candidate.id, known && tokens && this.lastTokens.get(candidate.id) === tokens ? known.hash : fingerprint(candidate)];
    }));
    this.lastTokens = sameTokens;
    const added = active.filter((candidate) => !this.known.has(candidate.id));
    const changed = active.filter((candidate) => { const old = this.known.get(candidate.id); return old !== undefined && old.hash !== hashes.get(candidate.id); });
    const removed = [...this.known.keys()].filter((id) => !hashes.has(id));
    const touched = added.length + changed.length + removed.length;
    if (!touched) {
      this.transaction(() => this.frame("delta", 0, signature));
      return { frame: "none", added: 0, changed: 0, removed: 0, ms: performance.now() - started };
    }
    const sinceKey = (this.sql("SELECT coalesce(sum(candidates), 0) AS n FROM frames WHERE seq > coalesce((SELECT max(seq) FROM frames WHERE kind = 'key'), 0)").get() as { n: number }).n;
    const budget = Math.max(32, active.length * KEYFRAME_SHARE);
    if (!this.known.size || touched > budget || sinceKey + touched > budget * 2) {
      const search = index ?? new ContextSearchIndex(active);
      this.writeKeyframe(buildClusterIndex(search), search, signature);
      return { frame: "key", added: added.length, changed: changed.length, removed: removed.length, ms: performance.now() - started };
    }
    this.writeDelta(added, changed, removed, hashes, signature);
    return { frame: "delta", added: added.length, changed: changed.length, removed: removed.length, ms: performance.now() - started };
  }

  writeKeyframe(clusters: ClusterIndex, index: Pick<ContextSearchIndex, "links">, signature: string): void {
    this.transaction(() => {
      this.db.exec(TABLES.filter((table) => table !== "frames").map((table) => `DELETE FROM ${table};`).join(" "));
      const rows = new Map<string, number>();
      let clusterRow = 0;
      for (const cluster of clusters.clusters) {
        clusterRow += 1;
        const members = cluster.members.map((member) => ({ member, tokens: clusters.state.tokensOf.get(member.id) ?? candidateTokens(member) }));
        this.sql("INSERT INTO clusters (row, label, terms, size, scopes, last_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(clusterRow, cluster.label, JSON.stringify(cluster.terms), cluster.members.length, cluster.scopes, cluster.lastAt);
        this.sql("INSERT INTO clusters_fts (rowid, text) VALUES (?, ?)").run(clusterRow, ftsText(centroid(members, cluster)));
        for (const term of cluster.terms) this.sql("INSERT OR IGNORE INTO cluster_terms (term, cluster) VALUES (?, ?)").run(term, clusterRow);
        for (const { member, tokens } of members) {
          rows.set(member.id, this.insertCandidate(member, clusterRow, tokens, fingerprint(member)));
          this.rememberSubject(member, clusterRow);
        }
      }
      const edge = this.sql("INSERT OR REPLACE INTO edges (src, dst, weight) VALUES (?, ?, ?)");
      const pending = this.sql("INSERT OR IGNORE INTO pending (target, src) VALUES (?, ?)");
      for (const cluster of clusters.clusters) for (const member of cluster.members) {
        const src = rows.get(member.id)!;
        for (const neighbor of index.links.neighbors(member.id)) {
          const dst = rows.get(neighbor.candidate.id);
          if (dst !== undefined && neighbor.weight >= MENTION_WEIGHT) edge.run(src, dst, neighbor.weight);
        }
        for (const target of member.links) if (!rows.has(target) && target !== member.id) pending.run(target, src);
      }
      this.frame("key", rows.size, signature);
    });
    this.refreshKnown(true);
  }

  private writeDelta(
    added: readonly ContextCandidate[], changed: readonly ContextCandidate[], removed: readonly string[],
    hashes: ReadonlyMap<string, string>, signature: string,
  ): void {
    this.loadDf();
    this.transaction(() => {
      const dirty = new Set<number>();
      for (const id of removed) {
        const row = this.known.get(id)!.row;
        dirty.add(this.clusterOfRow(row));
        this.deleteRow(row);
        this.known.delete(id);
      }
      for (const candidate of changed) {
        const row = this.known.get(candidate.id)!.row;
        const tokens = candidateTokens(candidate);
        const hash = hashes.get(candidate.id)!;
        dirty.add(this.clusterOfRow(row));
        this.adjustDf(this.tokensOfRow(row), -1);
        this.adjustDf(tokens, 1);
        this.sql("UPDATE candidates SET hash = ?, tokens = ?, data = ? WHERE row = ?").run(hash, tokens.join(" "), JSON.stringify(candidate), row);
        this.sql("DELETE FROM candidates_fts WHERE rowid = ?").run(row);
        this.sql("INSERT INTO candidates_fts (rowid, text) VALUES (?, ?)").run(row, ftsText(tokens));
        this.linkRow(candidate, row);
        this.known.set(candidate.id, { row, hash });
      }
      for (const candidate of added) {
        const tokens = candidateTokens(candidate);
        const hash = hashes.get(candidate.id)!;
        const cluster = this.placeNew(candidate, tokens);
        const row = this.insertCandidate(candidate, cluster, tokens, hash);
        this.rememberSubject(candidate, cluster);
        this.linkRow(candidate, row);
        this.known.set(candidate.id, { row, hash });
        dirty.add(cluster);
      }
      for (const cluster of dirty) this.refreshCluster(cluster);
      this.frame("delta", added.length + changed.length + removed.length, signature);
    });
  }

  private placeNew(candidate: ContextCandidate, tokens: readonly string[]): number {
    const fits = (cluster: number | undefined): cluster is number => {
      if (cluster === undefined) return false;
      const size = (this.sql("SELECT size FROM clusters WHERE row = ?").get(cluster) as { size?: number } | undefined)?.size;
      return size !== undefined && size < MAX_SIZE;
    };
    const waiting = this.sql("SELECT c.row, c.cluster, c.id FROM pending p JOIN candidates c ON c.row = p.src WHERE p.target = ? ORDER BY c.row")
      .all(candidate.id) as { row: number; cluster: number; id: string }[];
    const neighbors = [...this.referencedRows(candidate), ...waiting];
    if (neighbors.length <= MAX_LINK_DEGREE) {
      for (const { row, cluster } of neighbors) {
        const degree = (this.sql("SELECT count(*) AS n FROM edges WHERE src = ?").get(row) as { n: number }).n;
        if (degree <= MAX_LINK_DEGREE && fits(cluster)) return cluster;
      }
    }
    const subject = (this.sql("SELECT cluster FROM subjects WHERE key = ?").get(candidate.subject.trim().toLowerCase()) as { cluster?: number } | undefined)?.cluster;
    if (fits(subject)) return subject;
    const terms = signature([tokens], this.documentFrequency(tokens), this.known.size + 1, SIGNATURE_TERMS);
    if (terms.length) {
      const best = this.sql(`SELECT t.cluster, count(*) AS shared, json_array_length(k.terms) AS size FROM cluster_terms t
        JOIN clusters k ON k.row = t.cluster WHERE t.term IN (SELECT value FROM json_each(?1))
        GROUP BY t.cluster HAVING shared >= 2 AND shared / sqrt(max(1, ?2) * max(1, size)) >= 0.5
        ORDER BY shared DESC, t.cluster LIMIT 4`).all(JSON.stringify(terms), terms.length) as { cluster: number }[];
      for (const row of best) if (fits(row.cluster)) return row.cluster;
    }
    const row = Number(this.sql("INSERT INTO clusters (label, terms, size, scopes, last_at) VALUES (?, '[]', 0, 0, 0)").run(clusterLabel([candidate])).lastInsertRowid);
    this.sql("INSERT INTO clusters_fts (rowid, text) VALUES (?, '')").run(row);
    return row;
  }

  private refreshCluster(cluster: number): void {
    const members = (this.sql("SELECT tokens, data FROM candidates WHERE cluster = ? ORDER BY row").all(cluster) as { tokens: string; data: string }[])
      .map((row) => ({ tokens: row.tokens ? row.tokens.split(" ") : [], candidate: JSON.parse(row.data) as ContextCandidate }));
    this.sql("DELETE FROM cluster_terms WHERE cluster = ?").run(cluster);
    this.sql("DELETE FROM clusters_fts WHERE rowid = ?").run(cluster);
    if (!members.length) { this.sql("DELETE FROM clusters WHERE row = ?").run(cluster); return; }
    const vocabulary = [...new Set(members.flatMap((member) => member.tokens))];
    const terms = signature(members.map((member) => member.tokens), this.documentFrequency(vocabulary), this.known.size, SIGNATURE_TERMS);
    const refs = members.map((member) => member.candidate);
    const label = clusterLabel(refs);
    this.sql("UPDATE clusters SET label = ?, terms = ?, size = ?, scopes = ?, last_at = ? WHERE row = ?").run(
      label, JSON.stringify(terms), refs.length, new Set(refs.map((ref) => ref.scopeId ?? "")).size,
      refs.reduce((max, ref) => Math.max(max, ref.createdAt), 0), cluster);
    for (const term of terms) this.sql("INSERT OR IGNORE INTO cluster_terms (term, cluster) VALUES (?, ?)").run(term, cluster);
    this.sql("INSERT INTO clusters_fts (rowid, text) VALUES (?, ?)").run(cluster, ftsText(centroid(members, { terms, label })));
  }

  private linkRow(candidate: ContextCandidate, row: number): void {
    const edge = this.sql("INSERT INTO edges (src, dst, weight) VALUES (?, ?, ?) ON CONFLICT (src, dst) DO UPDATE SET weight = max(weight, excluded.weight)");
    const both = (a: number, b: number, weight: number) => { edge.run(a, b, weight); edge.run(b, a, weight); };
    for (const target of this.referencedRows(candidate)) {
      if (target.row !== row) both(row, target.row, candidate.links.includes(target.id) ? LINK_WEIGHT : MENTION_WEIGHT);
    }
    const found = new Set(this.referencedRows(candidate).map((target) => target.id));
    for (const target of candidate.links) {
      if (!found.has(target) && target !== candidate.id) this.sql("INSERT OR IGNORE INTO pending (target, src) VALUES (?, ?)").run(target, row);
    }
    for (const source of this.sql("SELECT src FROM pending WHERE target = ?").all(candidate.id) as { src: number }[]) both(source.src, row, LINK_WEIGHT);
    this.sql("DELETE FROM pending WHERE target = ?").run(candidate.id);
  }

  private referencedRows(candidate: ContextCandidate): { row: number; cluster: number; id: string }[] {
    const ids = new Set(candidate.links);
    for (const word of idLikeWords(`${candidate.summary} ${candidate.body} ${candidate.terms.join(" ")}`)) ids.add(word);
    ids.delete(candidate.id);
    if (!ids.size) return [];
    return this.sql("SELECT row, cluster, id FROM candidates WHERE id IN (SELECT value FROM json_each(?)) ORDER BY row").all(JSON.stringify([...ids])) as { row: number; cluster: number; id: string }[];
  }

  documentFrequency(tokens: readonly string[]): Map<string, number> {
    const cached = this.df;
    if (cached) return new Map(tokens.map((token) => [token, cached.get(ftsWord(token)) ?? 0]));
    const one = this.sql("SELECT doc FROM candidates_vocab WHERE term = ?");
    return new Map(tokens.map((token) => [token, (one.get(ftsWord(token)) as { doc?: number } | undefined)?.doc ?? 0]));
  }

  private loadDf(): Map<string, number> {
    this.df ??= new Map((this.sql("SELECT term, doc FROM candidates_vocab").all() as { term: string; doc: number }[]).map((row) => [row.term, row.doc]));
    return this.df;
  }

  private adjustDf(tokens: readonly string[], delta: number): void {
    const df = this.df;
    if (!df) return;
    for (const word of new Set(tokens.map(ftsWord))) {
      const next = (df.get(word) ?? 0) + delta;
      if (next > 0) df.set(word, next); else df.delete(word);
    }
  }

  private tokensOfRow(row: number): string[] {
    const tokens = (this.sql("SELECT tokens FROM candidates WHERE row = ?").get(row) as { tokens?: string } | undefined)?.tokens;
    return tokens ? tokens.split(" ") : [];
  }

  private rememberSubject(candidate: ContextCandidate, cluster: number): void {
    const subject = candidate.subject.trim().toLowerCase();
    if (subject.length >= 3) this.sql("INSERT OR IGNORE INTO subjects (key, cluster) VALUES (?, ?)").run(subject, cluster);
  }

  private insertCandidate(candidate: ContextCandidate, cluster: number, tokens: readonly string[], hash: string): number {
    const row = Number(this.sql("INSERT INTO candidates (id, cluster, hash, tokens, data) VALUES (?, ?, ?, ?, ?)")
      .run(candidate.id, cluster, hash, tokens.join(" "), JSON.stringify(candidate)).lastInsertRowid);
    this.sql("INSERT INTO candidates_fts (rowid, text) VALUES (?, ?)").run(row, ftsText(tokens));
    this.adjustDf(tokens, 1);
    return row;
  }

  private deleteRow(row: number): void {
    this.adjustDf(this.tokensOfRow(row), -1);
    this.sql("DELETE FROM candidates WHERE row = ?").run(row);
    this.sql("DELETE FROM candidates_fts WHERE rowid = ?").run(row);
    this.sql("DELETE FROM edges WHERE src = ? OR dst = ?").run(row, row);
    this.sql("DELETE FROM pending WHERE src = ?").run(row);
  }

  private clusterOfRow(row: number): number {
    return (this.sql("SELECT cluster FROM candidates WHERE row = ?").get(row) as { cluster: number }).cluster;
  }

  private refreshKnown(force = false): void {
    const last = (this.sql("SELECT coalesce(max(seq), 0) AS seq FROM frames").get() as { seq: number }).seq;
    if (!force && last === this.seenFrame) return;
    this.df = undefined;
    if (!force) this.lastTokens = new Map();
    this.known = new Map((this.sql("SELECT id, row, hash FROM candidates").all() as { id: string; row: number; hash: string }[])
      .map((item) => [item.id, { row: item.row, hash: item.hash }]));
    this.seenFrame = last;
  }

  private frame(kind: "key" | "delta", candidates: number, signature: string): void {
    this.sql("INSERT INTO frames (kind, at, candidates, signature) VALUES (?, ?, ?, ?)").run(kind, Date.now(), candidates, signature);
    this.seenFrame = (this.sql("SELECT max(seq) AS seq FROM frames").get() as { seq: number }).seq;
  }

  private transaction(fn: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try { fn(); this.db.exec("COMMIT"); } catch (error) {
      this.db.exec("ROLLBACK");
      this.df = undefined; this.seenFrame = -1;
      throw error;
    }
  }
}

export function candidateTokens(candidate: ContextCandidate): string[] {
  return tokenize(`${candidate.terms.join(" ")} ${candidate.subject} ${candidate.summary} ${candidate.body}`);
}

export function ftsWord(token: string): string {
  return token.replace(/[^\p{L}\p{N}_]/gu, "_");
}

function ftsText(tokens: readonly string[]): string {
  return tokens.map(ftsWord).join(" ");
}
