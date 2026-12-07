import type { ContextCandidate } from "./context-candidate.js";
import type { CandidateNeighbor } from "./context-links.js";
import { retrieve, type RetrievalIndex, type RetrievedCandidate } from "./context-retriever.js";
import { buildSynonyms, expandQuery, tokenize, type SynonymIndex } from "./lexical-search.js";
import type { GraphMemory } from "./talosmem-model.js";

export interface TalosTopic {
  readonly id: string;
  readonly label: string;
  readonly size: number;
  readonly scopes: number;
  readonly score: number;
  readonly matches: number;
}

export interface TalosRecall {
  readonly results: readonly RetrievedCandidate[];
  readonly topics: readonly TalosTopic[];
  readonly scanned: number;
  readonly fallback: boolean;
}

export interface TalosRecallOptions {
  readonly limit?: number;
  readonly maxClusters?: number;
  readonly clusterRatio?: number;
  readonly rareMax?: number;
  readonly seeds?: number;
  readonly synonyms?: SynonymIndex;
}

interface QueryTerm { readonly id: number; readonly weight: number }
interface Ranked { readonly cluster: number; readonly score: number }

const DEFAULT_SYNONYM_INDEX = buildSynonyms();
const WIDEN_STEP = 8;
const MIN_TRANSITIVE_WEIGHT = 0.5;
const CASTLE_WEIGHT = 0.18;
const CLUSTER_K1 = 1.2, CLUSTER_B = 0.3;
const DOC_K1 = 1.2, DOC_B = 0.75;
const SEEDS = 6;
const LEXICAL_KEEP = 1, LEXICAL_FLOOR = 5;
const SEED_DF_SHARE = 0.005, SEED_DF_MIN = 64;

export function talosTopics(model: GraphMemory, query: string, limit = 5, synonyms?: SynonymIndex): readonly TalosTopic[] {
  const terms = queryTerms(model, query, synonyms ?? DEFAULT_SYNONYM_INDEX);
  return rankClusters(model, terms).slice(0, limit).map((row) => topic(model, row, terms));
}

export function talosRecall(model: GraphMemory, query: string, opts: TalosRecallOptions = {}): TalosRecall {
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 24;
  const synonyms = opts.synonyms ?? DEFAULT_SYNONYM_INDEX;
  const terms = queryTerms(model, query, synonyms);
  if (!terms.length) return { results: [], topics: [], scanned: 0, fallback: false };
  const maxClusters = opts.maxClusters ?? 4;
  const ranked = rankClusters(model, terms);
  const best = ranked[0]?.score ?? 0;
  const chosen = ranked.filter((row, i) => i < maxClusters && row.score >= best * (opts.clusterRatio ?? 0.5));
  const selected = new Set(chosen.map((row) => row.cluster));
  for (const cluster of rareClusters(model, query, opts.rareMax ?? 8)) selected.add(cluster);
  for (const cluster of seedClusters(model, terms, opts.seeds ?? SEEDS)) selected.add(cluster);
  const topics = ranked.slice(0, Math.max(maxClusters, 8)).map((row) => topic(model, row, terms, false));
  let next = chosen.length;
  let scanned = 0;
  for (;;) {
    if (selected.size) {
      const fine = finePass(model, query, terms, limit, synonyms, selected);
      scanned += fine.scanned;
      if (fine.results.length >= limit) return { results: fine.results, topics, scanned, fallback: false };
      if (next >= ranked.length) {
        const tail = finePass(model, query, terms, limit * 2, synonyms, undefined, new Set(fine.results.map((item) => item.candidate.id)));
        scanned += tail.scanned;
        const floor = fine.results.reduce((min, item) => Math.min(min, item.retrievalScore), Infinity);
        const extra = tail.results.slice(0, limit - fine.results.length)
          .map((item) => Number.isFinite(floor) ? { ...item, retrievalScore: Math.min(item.retrievalScore, floor * 0.99) } : item);
        return { results: [...fine.results, ...extra], topics, scanned, fallback: extra.length > 0 };
      }
    } else if (next >= ranked.length) {
      const flat = finePass(model, query, terms, limit, synonyms, undefined);
      return { results: flat.results, topics, scanned: flat.scanned, fallback: true };
    }
    for (const row of ranked.slice(next, next + WIDEN_STEP)) selected.add(row.cluster);
    next += WIDEN_STEP;
  }
}

export function talosSearchFlat(model: GraphMemory, query: string, limit: number, synonyms?: SynonymIndex): readonly ContextCandidate[] {
  const terms = queryTerms(model, query, synonyms ?? DEFAULT_SYNONYM_INDEX);
  return [...flatScores(model, terms)].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, limit).map(([n]) => model.candidate(n));
}

function queryTerms(model: GraphMemory, query: string, synonyms: SynonymIndex): QueryTerm[] {
  const out: QueryTerm[] = [];
  for (const term of expandQuery(tokenize(query), synonyms)) {
    const id = model.termId(term.term);
    if (id !== undefined) out.push({ id, weight: term.weight });
  }
  return out;
}

function rankClusters(model: GraphMemory, terms: readonly QueryTerm[]): Ranked[] {
  const total = Math.max(1, model.clusterCount);
  const avg = model.avgClusterLength() || 1;
  const scores = new Map<number, number>();
  for (const term of terms) {
    const df = model.cdf(term.id);
    if (df <= 0) continue;
    const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
    model.forEachCentroid(term.id, (c, tf) => {
      if (!model.clusters[c]?.alive) return;
      const norm = tf + CLUSTER_K1 * (1 - CLUSTER_B + CLUSTER_B * model.clusterLen(c) / avg);
      scores.set(c, (scores.get(c) ?? 0) + term.weight * idf * (tf * (CLUSTER_K1 + 1)) / norm);
    });
  }
  return [...scores].map(([cluster, score]) => ({ cluster, score }))
    .sort((a, b) => b.score - a.score || model.clusters[b.cluster]!.lastAt - model.clusters[a.cluster]!.lastAt || a.cluster - b.cluster);
}

function rareClusters(model: GraphMemory, query: string, rareMax: number): Set<number> {
  const out = new Set<number>();
  if (rareMax <= 0) return out;
  for (const word of new Set(tokenize(query))) {
    const id = model.termId(word);
    if (id === undefined) continue;
    const df = model.df(id);
    if (df > 0 && df <= rareMax) model.forEachPosting(id, (n) => out.add(model.cluster(n)));
  }
  return out;
}

function seedClusters(model: GraphMemory, terms: readonly QueryTerm[], seeds: number): Set<number> {
  const out = new Set<number>();
  if (seeds <= 0) return out;
  const cap = Math.max(SEED_DF_MIN, Math.floor(model.size * SEED_DF_SHARE));
  const scores = flatScores(model, terms.filter((term) => model.df(term.id) <= cap));
  for (const [n] of [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, seeds)) out.add(model.cluster(n));
  return out;
}

function bm25(model: GraphMemory, term: QueryTerm, tf: number, n: number, idf: number, avg: number): number {
  return term.weight * idf * (tf * (DOC_K1 + 1)) / (tf + DOC_K1 * (1 - DOC_B + DOC_B * model.docLength(n) / avg));
}

function idfOf(model: GraphMemory, term: number): number {
  const df = model.df(term);
  return df > 0 ? Math.log(1 + (model.size - df + 0.5) / (df + 0.5)) : 0;
}

function flatScores(model: GraphMemory, terms: readonly QueryTerm[]): Map<number, number> {
  const avg = model.avgDocLength();
  const scores = new Map<number, number>();
  for (const term of terms) {
    const idf = idfOf(model, term.id);
    if (idf) model.forEachPosting(term.id, (n, tf) => scores.set(n, (scores.get(n) ?? 0) + bm25(model, term, tf, n, idf, avg)));
  }
  return scores;
}

function clusterScores(model: GraphMemory, terms: readonly QueryTerm[], clusters: ReadonlySet<number>): { scores: Map<number, number>; scanned: number } {
  const avg = model.avgDocLength();
  const idf = terms.map((term) => idfOf(model, term.id));
  const scores = new Map<number, number>();
  let scanned = 0;
  for (const c of clusters) for (const n of model.members(c)) {
    scanned++;
    let score = 0;
    for (const [i, term] of terms.entries()) {
      if (!idf[i]) continue;
      const tf = model.tf(n, term.id);
      if (tf) score += bm25(model, term, tf, n, idf[i]!, avg);
    }
    if (score > 0) scores.set(n, score);
  }
  return { scores, scanned };
}

function finePass(
  model: GraphMemory, query: string, terms: readonly QueryTerm[], limit: number, synonyms: SynonymIndex,
  clusters: ReadonlySet<number> | undefined, exclude?: ReadonlySet<string>,
): { readonly results: readonly RetrievedCandidate[]; readonly scanned: number } {
  const { scores, scanned } = clusters ? clusterScores(model, terms, clusters) : { scores: flatScores(model, terms), scanned: 0 };
  const direct = [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, Math.max(limit * 4, 64));
  if (!direct.length) return { results: [], scanned };
  const inside = (n: number) => !clusters || clusters.has(model.cluster(n));
  const edges = new Map<number, [number, number][]>();
  let frontier = direct.map(([n]) => n);
  const nodes = new Set(frontier);
  for (let hop = 1; hop <= 2 && frontier.length; hop++) {
    const nextFrontier: number[] = [];
    for (const n of frontier) {
      const list = model.neighbors(n).filter(([m]) => inside(m));
      edges.set(n, list);
      for (const [m, weight] of list) if (!nodes.has(m)) { nodes.add(m); if (weight >= MIN_TRANSITIVE_WEIGHT) nextFrontier.push(m); }
    }
    frontier = nextFrontier;
  }
  const byNode = new Map<number, ContextCandidate>();
  const docs: { ref: ContextCandidate; tokens: string[] }[] = [];
  for (const n of nodes) {
    const candidate = model.candidate(n);
    if (exclude?.has(candidate.id)) continue;
    byNode.set(n, candidate);
    docs.push({ ref: candidate, tokens: model.tokens(n) });
  }
  const candidates = docs.map((doc) => doc.ref);
  const view: RetrievalIndex = { candidates, docs, links: neighborSource(candidates, byNode, edges) };
  const lexicalScores = new Map<string, number>();
  for (const [n, score] of direct) { const candidate = byNode.get(n); if (candidate) lexicalScores.set(candidate.id, score); }
  const fused = retrieve(candidates, { query, limit, index: view, lexicalScores, synonyms });
  return { results: keepLexicalTop(fused, direct.map(([n]) => byNode.get(n)).filter((c) => c !== undefined), lexicalScores), scanned: scanned + nodes.size };
}

function keepLexicalTop(
  fused: readonly RetrievedCandidate[], direct: readonly ContextCandidate[], lexicalScores: ReadonlyMap<string, number>,
): readonly RetrievedCandidate[] {
  const out = [...fused];
  for (const [i, candidate] of direct.slice(0, LEXICAL_KEEP).entries()) {
    const at = out.findIndex((item) => item.candidate.id === candidate.id);
    if (at >= 0 && at < LEXICAL_FLOOR - LEXICAL_KEEP + i + 1) continue;
    const item = at >= 0 ? out.splice(at, 1)[0]! : { candidate, lexScore: lexicalScores.get(candidate.id) ?? 0, graphScore: 0, retrievalScore: 0, viaLink: false };
    const slot = Math.min(LEXICAL_FLOOR - LEXICAL_KEEP + i, out.length);
    const below = out[slot]?.retrievalScore;
    out.splice(slot, 0, { ...item, retrievalScore: below === undefined ? item.retrievalScore : Math.max(item.retrievalScore, below) });
  }
  return out.slice(0, Math.max(fused.length, 1));
}

function neighborSource(
  candidates: readonly ContextCandidate[], byNode: ReadonlyMap<number, ContextCandidate>, edges: ReadonlyMap<number, readonly [number, number][]>,
): RetrievalIndex["links"] {
  const nodeOf = new Map([...byNode].map(([n, candidate]) => [candidate.id, n]));
  const castles = new Map<string, ContextCandidate[]>();
  for (const candidate of candidates) {
    const castle = castleOf(candidate.id);
    if (castle) castles.set(castle, [...(castles.get(castle) ?? []), candidate]);
  }
  return {
    neighbors(id: string): readonly CandidateNeighbor[] {
      const out = new Map<string, CandidateNeighbor>();
      for (const [m, weight] of edges.get(nodeOf.get(id) ?? -1) ?? []) {
        const candidate = byNode.get(m);
        if (candidate) out.set(candidate.id, { candidate, weight });
      }
      const castle = castleOf(id);
      for (const sibling of castle ? castles.get(castle) ?? [] : []) {
        if (sibling.id !== id && !out.has(sibling.id)) out.set(sibling.id, { candidate: sibling, weight: CASTLE_WEIGHT });
      }
      return [...out.values()];
    },
  };
}

function castleOf(id: string): string {
  const slash = id.indexOf("/");
  return slash > 0 ? id.slice(0, slash) : "";
}

function topic(model: GraphMemory, row: Ranked, terms: readonly QueryTerm[], count = true): TalosTopic {
  const cluster = model.clusters[row.cluster]!;
  const members = model.members(row.cluster);
  const matches = count ? members.filter((n) => terms.some((term) => model.tf(n, term.id) > 0)).length : 0;
  return { id: `K${row.cluster}`, label: cluster.label, size: members.length, scopes: cluster.scopes, score: row.score, matches };
}
