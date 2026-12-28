import type { RetrievedCandidate } from "./context-retriever.js";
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
}

export interface TalosRecallOptions {
  readonly limit?: number;
  readonly synonyms?: SynonymIndex;
  readonly evidence?: (id: string) => boolean;
  readonly groupOf?: (id: string) => string;
}

interface QueryTerm { readonly id: number; readonly weight: number }
interface Ranked { readonly cluster: number; readonly score: number }
type Scored = readonly [number, number];

const DEFAULT_SYNONYM_INDEX = buildSynonyms();
const CLUSTER_K1 = 1.2, CLUSTER_B = 0.3;
const DOC_K1 = 1.2, DOC_B = 0.75;
const SEEDS = 24;
const EXACT_KEEP = 8;
const LEXICAL_FLOOR = 5;
const LINK_WEIGHT = 0.68;
const BRIDGE_GAIN = 2;
const BRIDGE_MAX = 512;

export function talosTopics(model: GraphMemory, query: string, limit = 5, synonyms?: SynonymIndex): readonly TalosTopic[] {
  const terms = queryTerms(model, query, synonyms ?? DEFAULT_SYNONYM_INDEX);
  return rankClusters(model, terms).slice(0, limit).map((row) => topic(model, row, terms));
}

export function talosRecall(model: GraphMemory, query: string, opts: TalosRecallOptions = {}): TalosRecall {
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 24;
  const terms = queryTerms(model, query, opts.synonyms ?? DEFAULT_SYNONYM_INDEX);
  const lexical = flatScores(model, terms);
  if (!lexical.size) return { results: [] };
  const isEvidence = (n: number) => opts.evidence?.(model.id(n)) ?? false;
  const ranked = byScore(lexical);
  const direct = ranked.filter(([n]) => !isEvidence(n));
  const seeds = [...direct.slice(0, SEEDS), ...(opts.evidence ? ranked.filter(([n]) => isEvidence(n)).slice(0, SEEDS) : [])];
  const spread = propagate(model, seeds);
  const total = new Map(lexical);
  for (const [n, gain] of spread) total.set(n, (total.get(n) ?? 0) + gain);
  const order = byScore(total).filter(([n]) => !isEvidence(n)).map(([n]) => n);
  const chosen = select(model, order, exactMatches(model, query, direct), direct[0]?.[0], limit, opts.groupOf);
  return { results: withScores(model, chosen, lexical, spread) };
}

function propagate(model: GraphMemory, seeds: readonly Scored[]): Map<number, number> {
  const gains = new Map<number, number>();
  const add = (n: number, gain: number) => gains.set(n, (gains.get(n) ?? 0) + gain);
  for (const [n, score] of seeds) {
    const neighbors = model.neighbors(n);
    for (const [m, weight] of neighbors) add(m, score * weight / Math.sqrt(neighbors.length));
    const bridges = bridgesOf(model, n);
    for (const sources of bridges) {
      const gain = BRIDGE_GAIN * score * LINK_WEIGHT * LINK_WEIGHT / Math.sqrt(bridges.length * sources.length);
      for (const m of sources) if (m !== n) add(m, gain);
    }
  }
  return gains;
}

function bridgesOf(model: GraphMemory, n: number): number[][] {
  if (!model.pending.size) return [];
  const bridges: number[][] = [];
  for (const target of new Set(model.candidate(n).links)) {
    const waiting = model.pending.get(target);
    if (!waiting || waiting.size < 2 || waiting.size > BRIDGE_MAX) continue;
    const sources = [...waiting].map((id) => model.nodeOf(id)).filter((m): m is number => m !== undefined);
    if (sources.length > 1) bridges.push(sources);
  }
  return bridges;
}

function exactMatches(model: GraphMemory, query: string, direct: readonly Scored[]): number[] {
  const words = [...new Set(tokenize(query))].map((word) => model.termId(word));
  if (!words.length || words.some((word) => word === undefined)) return [];
  const out: number[] = [];
  const hits = new Map<number, number>();
  for (const word of words) model.forEachPosting(word!, (n) => hits.set(n, (hits.get(n) ?? 0) + 1));
  for (const [n] of direct) {
    if (hits.get(n) === words.length) out.push(n);
    if (out.length >= EXACT_KEEP) break;
  }
  return out;
}

function select(
  model: GraphMemory, order: readonly number[], exact: readonly number[], best: number | undefined, limit: number, groupOf?: (id: string) => string,
): number[] {
  const chosen = exact.slice(0, limit);
  const taken = new Set(chosen);
  const groups = new Set(groupOf ? chosen.map((n) => groupOf(model.id(n))) : []);
  const repeated: number[] = [];
  for (const n of order) {
    if (chosen.length >= limit) break;
    if (taken.has(n)) continue;
    const group = groupOf?.(model.id(n));
    if (group !== undefined && groups.has(group)) { repeated.push(n); continue; }
    if (group !== undefined) groups.add(group);
    chosen.push(n);
  }
  const out = [...chosen, ...repeated].slice(0, limit);
  if (best === undefined || out.slice(0, LEXICAL_FLOOR).includes(best)) return out;
  const rest = out.filter((n) => n !== best);
  return [...rest.slice(0, LEXICAL_FLOOR - 1), best, ...rest.slice(LEXICAL_FLOOR - 1)].slice(0, limit);
}

function withScores(model: GraphMemory, chosen: readonly number[], lexical: ReadonlyMap<number, number>, spread: ReadonlyMap<number, number>): RetrievedCandidate[] {
  const results: RetrievedCandidate[] = [];
  let floor = 0;
  for (const n of [...chosen].reverse()) {
    const lexScore = lexical.get(n) ?? 0, graphScore = spread.get(n) ?? 0;
    floor = Math.max(lexScore + graphScore, floor * 1.0001);
    results.push({ candidate: model.candidate(n), lexScore, graphScore, retrievalScore: floor, viaLink: !lexScore });
  }
  return results.reverse();
}

function byScore(scores: ReadonlyMap<number, number>): Scored[] {
  return [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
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

function topic(model: GraphMemory, row: Ranked, terms: readonly QueryTerm[]): TalosTopic {
  const cluster = model.clusters[row.cluster]!;
  const members = model.members(row.cluster);
  const matches = members.filter((n) => terms.some((term) => model.tf(n, term.id) > 0)).length;
  return { id: `K${row.cluster}`, label: cluster.label, size: members.length, scopes: cluster.scopes, score: row.score, matches };
}
