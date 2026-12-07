import { ContextSearchIndex } from "./context-search-index.js";
import type { CandidateNeighbor } from "./context-links.js";

import type { ContextCandidate } from "./context-candidate.js";
import { activeCandidates } from "./supersession-graph.js";
import {
  buildSynonyms,
  expandQuery,
  bm25Score,
  tokenize,
  type IndexedDoc,
  type SynonymIndex,
} from "./lexical-search.js";

export interface RetrievalIndex {
  readonly candidates: readonly ContextCandidate[];
  readonly docs: readonly IndexedDoc<ContextCandidate>[];
  readonly links: {
    neighbors(id: string): readonly CandidateNeighbor[];
    explicit?(id: string): readonly CandidateNeighbor[];
  };
  readonly lexical?: ContextSearchIndex["lexical"];
}

export interface RetrieveOptions {
  readonly index?: RetrievalIndex;
  readonly legacy?: boolean;
  readonly query: string;
  readonly limit?: number;
  readonly expandLinks?: boolean;
  readonly minScore?: number;
  readonly synonyms?: SynonymIndex;
  readonly dropSuperseded?: boolean;
  readonly allow?: ReadonlySet<string>;
  readonly lexicalScores?: ReadonlyMap<string, number>;
}

export interface RetrievedCandidate {
  readonly candidate: ContextCandidate;
  readonly lexScore: number;
  readonly graphScore: number;
  readonly retrievalScore: number;
  readonly viaLink: boolean;
}

interface GraphNeighbor {
  readonly candidate: ContextCandidate;
  readonly weight: number;
}

interface GraphHit {
  readonly candidate: ContextCandidate;
  readonly score: number;
  readonly hop: 1 | 2;
}

const MAX_GRAPH_HOPS = 2;
const MAX_GRAPH_SEEDS = 8;
const MAX_GRAPH_NEIGHBORS = 12;
const MAX_GRAPH_VISITS = 96;
const SECOND_HOP_DECAY = 0.72;
const MIN_TRANSITIVE_WEIGHT = 0.5;
const RRF_K = 60;
const DEFAULT_SYNONYM_INDEX = buildSynonyms();
const GRAPH_RRF_WEIGHT = 1.15;

export function retrieve(
  pool: readonly ContextCandidate[],
  opts: RetrieveOptions,
): readonly RetrievedCandidate[] {
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 24;
  const minScore = typeof opts.minScore === "number" ? opts.minScore : 0;
  const expandLinks = opts.expandLinks ?? true;
  const synonyms = opts.synonyms ?? DEFAULT_SYNONYM_INDEX;

  const index = opts.legacy ? undefined : opts.index ?? new ContextSearchIndex(pool, undefined, opts.dropSuperseded ?? true);
  const candidates = index?.candidates ?? ((opts.dropSuperseded ?? true) ? activeCandidates(pool) : pool);
  if (!candidates.length) return [];

  const docs: readonly IndexedDoc<ContextCandidate>[] = index?.docs ?? candidates.map((c) => ({
    ref: c,
    tokens: tokenize(`${c.terms.join(" ")} ${c.subject} ${c.summary} ${c.body}`),
  }));
  const queryTokens = tokenize(opts.query);
  const queryTerms = expandQuery(queryTokens, synonyms);
  const allow = opts.allow;
  const given = opts.lexicalScores;
  const scored = given
    ? candidates.map((ref) => ({ ref, score: given.get(ref.id) ?? 0 }))
    : index?.lexical
    ? allow ? index.lexical.scoreSubset(queryTerms, allow) : index.lexical.score(queryTerms)
    : bm25Score(docs, queryTerms);
  const scoreById = new Map<string, number>();
  for (const s of scored) scoreById.set(s.ref.id, s.score);

  const direct = scored
    .filter((s) => s.score > minScore && (!allow || allow.has(s.ref.id)))
    .sort((a, b) => b.score - a.score || a.ref.id.localeCompare(b.ref.id));

  if (!direct.length) return [];

  if (!expandLinks) return lexicalFallback(direct, limit);

  const graph = expandGraph(candidates, direct, scoreById, limit, index?.links)
    .filter((hit) => !allow || allow.has(hit.candidate.id));
  if (!graph.length) return lexicalFallback(direct, limit);

  const lexicalRanks = rankMap(direct.map((item) => item.ref.id));
  const graphRanks = rankMap(graph.map((item) => item.candidate.id));
  const graphById = new Map(graph.map((item) => [item.candidate.id, item]));
  const maxGraph = graph[0]?.score ?? 1;
  const exactIds = new Set(
    docs
      .filter((doc) => lexicalRanks.has(doc.ref.id) && isExactMatch(queryTokens, doc.tokens))
      .map((doc) => doc.ref.id),
  );
  const byId = new Map<string, ContextCandidate>([
    ...direct.map((item) => [item.ref.id, item.ref] as const),
    ...graph.map((item) => [item.candidate.id, item.candidate] as const),
  ]);
  const union = new Set([...lexicalRanks.keys(), ...graphRanks.keys()]);
  const fused: RetrievedCandidate[] = [];

  for (const id of union) {
    const candidate = byId.get(id);
    if (!candidate) continue;
    const lexRank = lexicalRanks.get(id);
    const graphRank = graphRanks.get(id);
    const graphHit = graphById.get(id);
    const lexScore = scoreById.get(id) ?? 0;
    const graphScore = graphHit?.score ?? 0;
    const lexContribution = lexRank === undefined ? 0 : 1 / (RRF_K + lexRank);
    const graphStrength = maxGraph > 0 ? graphScore / maxGraph : 0;
    const graphContribution = graphRank === undefined
      ? 0
      : (GRAPH_RRF_WEIGHT * graphStrength) / (RRF_K + graphRank);
    fused.push({
      candidate,
      lexScore,
      graphScore,
      retrievalScore: lexContribution + graphContribution,
      viaLink: lexRank === undefined,
    });
  }

  return [...protectExactScores(fused, exactIds, lexicalRanks)]
    .sort((a, b) => compareFused(a, b, exactIds, lexicalRanks))
    .slice(0, limit);
}

function lexicalFallback(
  direct: readonly { readonly ref: ContextCandidate; readonly score: number }[],
  limit: number,
): readonly RetrievedCandidate[] {
  return direct.slice(0, limit).map((item) => ({
    candidate: item.ref,
    lexScore: item.score,
    graphScore: 0,
    retrievalScore: item.score,
    viaLink: false,
  }));
}

function expandGraph(
  candidates: readonly ContextCandidate[],
  direct: readonly { readonly ref: ContextCandidate; readonly score: number }[],
  scoreById: ReadonlyMap<string, number>,
  limit: number,
  links?: RetrievalIndex["links"],
): readonly GraphHit[] {
  const seedLimit = Math.min(direct.length, MAX_GRAPH_SEEDS, Math.max(2, Math.ceil(limit / 2)));
  const neighborLimit = Math.min(MAX_GRAPH_NEIGHBORS, Math.max(4, limit));
  const visitLimit = Math.min(MAX_GRAPH_VISITS, Math.max(16, limit * 4));
  const neighborsCache = new Map<string, readonly GraphNeighbor[]>();
  const hits = new Map<string, GraphHit>();
  let visits = 0;

  const neighborsOf = (source: ContextCandidate): readonly GraphNeighbor[] => {
    const cached = neighborsCache.get(source.id);
    if (cached) return cached;
    const neighbors = (links ? [...links.neighbors(source.id)] : candidates
      .filter((candidate) => candidate.id !== source.id)
      .map((candidate) => ({ candidate, weight: relationWeight(source, candidate) }))
      .filter((edge) => edge.weight > 0))
      .sort((a, b) =>
        b.weight - a.weight ||
        (scoreById.get(b.candidate.id) ?? 0) - (scoreById.get(a.candidate.id) ?? 0) ||
        a.candidate.id.localeCompare(b.candidate.id));
    neighborsCache.set(source.id, neighbors);
    return neighbors;
  };

  for (const seed of direct.slice(0, seedLimit)) {
    const seen = new Map<string, number>([[seed.ref.id, seed.score]]);
    const queue: { readonly candidate: ContextCandidate; readonly score: number; readonly hop: 0 | 1 }[] = [
      { candidate: seed.ref, score: seed.score, hop: 0 },
    ];

    while (queue.length && visits < visitLimit) {
      const current = queue.shift();
      if (!current) break;
      const allNeighbors = neighborsOf(current.candidate);
      const degreePenalty = allNeighbors.length > neighborLimit
        ? Math.sqrt(neighborLimit / allNeighbors.length)
        : 1;

      for (const edge of allNeighbors.slice(0, neighborLimit)) {
        const nextHop = current.hop + 1 as 1 | 2;
        if (nextHop > MAX_GRAPH_HOPS) continue;
        if (nextHop === 2 && edge.weight < MIN_TRANSITIVE_WEIGHT) continue;
        const decay = nextHop === 2 ? SECOND_HOP_DECAY : 1;
        const propagated = current.score * edge.weight * degreePenalty * decay;
        if (propagated <= 0 || propagated <= (seen.get(edge.candidate.id) ?? 0)) continue;
        seen.set(edge.candidate.id, propagated);
        if (edge.candidate.id === seed.ref.id) continue;

        const previous = hits.get(edge.candidate.id);
        if (!previous || propagated > previous.score) {
          hits.set(edge.candidate.id, { candidate: edge.candidate, score: propagated, hop: nextHop });
        }
        visits += 1;
        if (visits >= visitLimit) break;
        if (nextHop < MAX_GRAPH_HOPS && edge.weight >= MIN_TRANSITIVE_WEIGHT) {
          queue.push({ candidate: edge.candidate, score: propagated, hop: 1 });
        }
      }
    }
  }

  return [...hits.values()].sort((a, b) =>
    b.score - a.score || a.hop - b.hop || a.candidate.id.localeCompare(b.candidate.id));
}

function rankMap(ids: readonly string[]): ReadonlyMap<string, number> {
  return new Map(ids.map((id, index) => [id, index + 1]));
}

function isExactMatch(queryTokens: readonly string[], documentTokens: readonly string[]): boolean {
  const query = [...new Set(queryTokens)];
  if (!query.length) return false;
  const document = new Set(documentTokens);
  return query.every((token) => document.has(token));
}

function protectExactScores(
  items: readonly RetrievedCandidate[],
  exactIds: ReadonlySet<string>,
  lexicalRanks: ReadonlyMap<string, number>,
): readonly RetrievedCandidate[] {
  const exact = items
    .filter((item) => exactIds.has(item.candidate.id))
    .sort((a, b) =>
      (lexicalRanks.get(a.candidate.id) ?? Infinity) - (lexicalRanks.get(b.candidate.id) ?? Infinity)
      || a.candidate.id.localeCompare(b.candidate.id));
  if (!exact.length) return items;
  const ceiling = items.reduce((max, item) => Math.max(max, item.retrievalScore), 0);
  const step = Math.max(1e-9, ceiling * 0.01);
  const protectedScore = new Map(
    exact.map((item, index) => [item.candidate.id, ceiling + step * (exact.length - index)]),
  );
  return items.map((item) => {
    const retrievalScore = protectedScore.get(item.candidate.id);
    return retrievalScore === undefined ? item : { ...item, retrievalScore };
  });
}

function compareFused(
  a: RetrievedCandidate,
  b: RetrievedCandidate,
  exactIds: ReadonlySet<string>,
  lexicalRanks: ReadonlyMap<string, number>,
): number {
  const aExact = exactIds.has(a.candidate.id);
  const bExact = exactIds.has(b.candidate.id);
  if (aExact !== bExact) return aExact ? -1 : 1;
  if (aExact && bExact) {
    return (lexicalRanks.get(a.candidate.id) ?? Infinity) - (lexicalRanks.get(b.candidate.id) ?? Infinity)
      || a.candidate.id.localeCompare(b.candidate.id);
  }
  return b.retrievalScore - a.retrievalScore
    || Number(a.viaLink) - Number(b.viaLink)
    || b.lexScore - a.lexScore
    || a.candidate.id.localeCompare(b.candidate.id);
}

function relationWeight(seed: ContextCandidate, candidate: ContextCandidate): number {
  if (seed.links.includes(candidate.id) || candidate.links.includes(seed.id)) return 0.68;
  if (mentions(seed, candidate.id) || mentions(candidate, seed.id)) return 0.52;
  if (sameCastle(seed.id, candidate.id)) return 0.18;
  return 0;
}

function mentions(c: ContextCandidate, targetId: string): boolean {
  if (!targetId) return false;
  const hay = `${c.summary} ${c.body} ${c.terms.join(" ")}`.toLowerCase();
  const needle = targetId.toLowerCase();
  let from = 0;
  while (from < hay.length) {
    const index = hay.indexOf(needle, from);
    if (index < 0) return false;
    const before = index > 0 ? hay[index - 1] ?? "" : "";
    const afterIndex = index + needle.length;
    const after = afterIndex < hay.length ? hay[afterIndex] ?? "" : "";
    if (!/[a-z0-9_]/i.test(before) && !/[a-z0-9_]/i.test(after)) return true;
    from = index + needle.length;
  }
  return false;
}

function sameCastle(a: string, b: string): boolean {
  const pa = a.includes("/") ? a.slice(0, a.indexOf("/")) : "";
  const pb = b.includes("/") ? b.slice(0, b.indexOf("/")) : "";
  return Boolean(pa) && pa === pb;
}
