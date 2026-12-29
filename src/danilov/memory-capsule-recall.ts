import type { ContextCandidate } from "./context-candidate.js";
import type { CandidateNeighbor } from "./context-links.js";
import { retrieve, type RetrievalIndex, type RetrievedCandidate } from "./context-retriever.js";
import { buildSynonyms, expandQuery, tokenize, type SynonymIndex } from "./lexical-search.js";
import { ftsWord, type MemoryCapsule } from "./memory-capsule.js";

export interface CapsuleTopic {
  readonly id: string;
  readonly label: string;
  readonly size: number;
  readonly scopes: number;
  readonly score: number;
  readonly matches: number;
}

export interface CapsuleRecall {
  readonly results: readonly RetrievedCandidate[];
  readonly topics: readonly CapsuleTopic[];
  readonly scanned: number;
  readonly fallback: boolean;
}

export interface CapsuleRecallOptions {
  readonly limit?: number;
  readonly maxClusters?: number;
  readonly clusterRatio?: number;
  readonly rareMax?: number;
  readonly directClusters?: number;
  readonly synonyms?: SynonymIndex;
}

interface RankedCluster { readonly row: number; readonly label: string; readonly size: number; readonly scopes: number; readonly rank: number }

const DEFAULT_SYNONYM_INDEX = buildSynonyms();
const WIDEN_STEP = 8;
const MIN_TRANSITIVE_WEIGHT = 0.5;
const CASTLE_WEIGHT = 0.18;

export function capsuleTopics(capsule: MemoryCapsule, query: string, limit = 5, synonyms?: SynonymIndex): readonly CapsuleTopic[] {
  const match = ftsQuery(query, synonyms ?? DEFAULT_SYNONYM_INDEX);
  return match ? withMatches(capsule, match, rankCapsuleClusters(capsule, match, limit)) : [];
}

export function capsuleRecall(capsule: MemoryCapsule, query: string, opts: CapsuleRecallOptions = {}): CapsuleRecall {
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 24;
  const synonyms = opts.synonyms ?? DEFAULT_SYNONYM_INDEX;
  const match = ftsQuery(query, synonyms);
  if (!match) return { results: [], topics: [], scanned: 0, fallback: false };
  const maxClusters = opts.maxClusters ?? 4;
  const ranked = rankCapsuleClusters(capsule, match, maxClusters + WIDEN_STEP * 2);
  const best = ranked[0]?.rank ?? 0;
  const chosen = ranked.filter((row, i) => i < maxClusters && row.rank <= best * (opts.clusterRatio ?? 0.5));
  const selected = new Set(chosen.map((row) => row.row));
  for (const cluster of rareCapsuleClusters(capsule, query, opts.rareMax ?? 8)) selected.add(cluster);
  for (const cluster of topMatchClusters(capsule, match, opts.directClusters ?? 0)) selected.add(cluster);
  const topics = ranked.slice(0, Math.max(maxClusters, 8)).map((row) => capsuleTopic(row, 0));
  let next = chosen.length;
  let scanned = 0;
  for (;;) {
    if (selected.size) {
      const fine = capsuleFinePass(capsule, query, match, limit, synonyms, [...selected]);
      scanned += fine.loaded;
      if (fine.results.length >= limit) return { results: fine.results, topics, scanned, fallback: false };
      if (next >= ranked.length) {
        const tail = capsuleFinePass(capsule, query, match, limit * 2, synonyms, undefined, new Set(fine.results.map((item) => item.candidate.id)));
        scanned += tail.loaded;
        const floor = fine.results.reduce((min, item) => Math.min(min, item.retrievalScore), Infinity);
        const extra = tail.results.slice(0, limit - fine.results.length)
          .map((item) => Number.isFinite(floor) ? { ...item, retrievalScore: Math.min(item.retrievalScore, floor * 0.99) } : item);
        return { results: [...fine.results, ...extra], topics, scanned, fallback: extra.length > 0 };
      }
    } else if (next >= ranked.length) {
      const flat = capsuleFinePass(capsule, query, match, limit, synonyms, undefined);
      return { results: flat.results, topics, scanned: flat.loaded, fallback: true };
    }
    for (const row of ranked.slice(next, next + WIDEN_STEP)) selected.add(row.row);
    next += WIDEN_STEP;
  }
}

export function capsuleSearchFlat(capsule: MemoryCapsule, query: string, limit: number, synonyms?: SynonymIndex): readonly ContextCandidate[] {
  const match = ftsQuery(query, synonyms ?? DEFAULT_SYNONYM_INDEX);
  if (!match) return [];
  return (capsule.sql(`SELECT c.data FROM candidates_fts JOIN candidates c ON c.row = candidates_fts.rowid
    WHERE candidates_fts MATCH ? ORDER BY bm25(candidates_fts), c.row LIMIT ?`).all(match, limit) as { data: string }[])
    .map((row) => JSON.parse(row.data) as ContextCandidate);
}

function rankCapsuleClusters(capsule: MemoryCapsule, match: string, limit: number): RankedCluster[] {
  return capsule.sql(`SELECT k.row, k.label, k.size, k.scopes, bm25(clusters_fts) AS rank FROM clusters_fts
    JOIN clusters k ON k.row = clusters_fts.rowid WHERE clusters_fts MATCH ? ORDER BY rank, k.last_at DESC LIMIT ?`).all(match, limit) as RankedCluster[];
}

function topMatchClusters(capsule: MemoryCapsule, match: string, count: number): number[] {
  if (count <= 0) return [];
  return (capsule.sql(`SELECT c.cluster FROM candidates_fts JOIN candidates c ON c.row = candidates_fts.rowid
    WHERE candidates_fts MATCH ? ORDER BY bm25(candidates_fts), c.row LIMIT ?`).all(match, count) as { cluster: number }[]).map((row) => row.cluster);
}

function rareCapsuleClusters(capsule: MemoryCapsule, query: string, rareMax: number): number[] {
  const words = [...new Set(tokenize(query))];
  if (!words.length || rareMax <= 0) return [];
  const df = capsule.documentFrequency(words);
  const rare = words.filter((word) => { const n = df.get(word) ?? 0; return n > 0 && n <= rareMax; });
  if (!rare.length) return [];
  return (capsule.sql(`SELECT DISTINCT c.cluster FROM candidates_fts JOIN candidates c ON c.row = candidates_fts.rowid
    WHERE candidates_fts MATCH ?`).all(rare.map((word) => `"${ftsWord(word)}"`).join(" OR ")) as { cluster: number }[]).map((row) => row.cluster);
}

function capsuleFinePass(
  capsule: MemoryCapsule, query: string, match: string, limit: number, synonyms: SynonymIndex,
  clusters: readonly number[] | undefined, exclude?: ReadonlySet<string>,
): { readonly results: readonly RetrievedCandidate[]; readonly loaded: number } {
  const inClusters = clusters ? JSON.stringify(clusters) : null;
  const direct = capsule.sql(`SELECT c.row, -bm25(candidates_fts) AS score FROM candidates_fts JOIN candidates c ON c.row = candidates_fts.rowid
    WHERE candidates_fts MATCH ?1 AND (?2 IS NULL OR c.cluster IN (SELECT value FROM json_each(?2)))
    ORDER BY bm25(candidates_fts), c.row LIMIT ?3`)
    .all(match, inClusters, Math.max(limit * 4, 64)) as { row: number; score: number }[];
  if (!direct.length) return { results: [], loaded: 0 };
  const edges = new Map<number, { dst: number; weight: number }[]>();
  let frontier = direct.map((item) => item.row);
  const rows = new Set(frontier);
  for (let hop = 1; hop <= 2 && frontier.length; hop++) {
    const found = capsule.sql(`SELECT e.src, e.dst, e.weight FROM edges e JOIN candidates c ON c.row = e.dst
      WHERE e.src IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR c.cluster IN (SELECT value FROM json_each(?2)))`)
      .all(JSON.stringify(frontier), inClusters) as { src: number; dst: number; weight: number }[];
    const nextFrontier: number[] = [];
    for (const edge of found) {
      const list = edges.get(edge.src) ?? [];
      list.push({ dst: edge.dst, weight: edge.weight }); edges.set(edge.src, list);
      if (!rows.has(edge.dst)) { rows.add(edge.dst); if (edge.weight >= MIN_TRANSITIVE_WEIGHT) nextFrontier.push(edge.dst); }
    }
    frontier = nextFrontier;
  }
  const loaded = capsule.sql("SELECT row, data, tokens FROM candidates WHERE row IN (SELECT value FROM json_each(?))")
    .all(JSON.stringify([...rows])) as { row: number; data: string; tokens: string }[];
  const byRow = new Map<number, ContextCandidate>();
  const docs = loaded.filter((item) => {
    const candidate = JSON.parse(item.data) as ContextCandidate;
    if (exclude?.has(candidate.id)) return false;
    byRow.set(item.row, candidate);
    return true;
  }).map((item) => ({ ref: byRow.get(item.row)!, tokens: item.tokens ? item.tokens.split(" ") : [] }));
  const candidates = docs.map((doc) => doc.ref);
  const view: RetrievalIndex = { candidates, docs, links: capsuleNeighbors(candidates, byRow, edges) };
  const lexicalScores = new Map<string, number>();
  for (const item of direct) { const candidate = byRow.get(item.row); if (candidate) lexicalScores.set(candidate.id, item.score); }
  return { results: retrieve(candidates, { query, limit, index: view, lexicalScores, synonyms }), loaded: loaded.length };
}

function capsuleNeighbors(
  candidates: readonly ContextCandidate[], byRow: ReadonlyMap<number, ContextCandidate>,
  edges: ReadonlyMap<number, readonly { dst: number; weight: number }[]>,
): RetrievalIndex["links"] {
  const rowOf = new Map([...byRow].map(([row, candidate]) => [candidate.id, row]));
  const castles = new Map<string, ContextCandidate[]>();
  for (const candidate of candidates) {
    const castle = candidate.id.includes("/") ? candidate.id.slice(0, candidate.id.indexOf("/")) : "";
    if (castle) castles.set(castle, [...(castles.get(castle) ?? []), candidate]);
  }
  return {
    neighbors(id: string): readonly CandidateNeighbor[] {
      const out = new Map<string, CandidateNeighbor>();
      for (const edge of edges.get(rowOf.get(id) ?? -1) ?? []) {
        const candidate = byRow.get(edge.dst);
        if (candidate) out.set(candidate.id, { candidate, weight: edge.weight });
      }
      const castle = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
      for (const sibling of castle ? castles.get(castle) ?? [] : []) {
        if (sibling.id !== id && !out.has(sibling.id)) out.set(sibling.id, { candidate: sibling, weight: CASTLE_WEIGHT });
      }
      return [...out.values()];
    },
  };
}

function withMatches(capsule: MemoryCapsule, match: string, ranked: readonly RankedCluster[]): CapsuleTopic[] {
  if (!ranked.length) return [];
  const counts = new Map((capsule.sql(`SELECT c.cluster, count(*) AS n FROM candidates_fts JOIN candidates c ON c.row = candidates_fts.rowid
    WHERE candidates_fts MATCH ? AND c.cluster IN (SELECT value FROM json_each(?)) GROUP BY c.cluster`)
    .all(match, JSON.stringify(ranked.map((row) => row.row))) as { cluster: number; n: number }[]).map((row) => [row.cluster, row.n]));
  return ranked.map((row) => capsuleTopic(row, counts.get(row.row) ?? 0));
}

function capsuleTopic(row: RankedCluster, matches: number): CapsuleTopic {
  return { id: `K${row.row}`, label: row.label, size: row.size, scopes: row.scopes, score: -row.rank, matches };
}

function ftsQuery(query: string, synonyms: SynonymIndex): string {
  const words = [...new Set(expandQuery(tokenize(query), synonyms).map((term) => ftsWord(term.term)))].filter(Boolean);
  return words.map((word) => `"${word}"`).join(" OR ");
}
