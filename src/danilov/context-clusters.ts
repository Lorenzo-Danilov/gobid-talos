import type { ContextCandidate } from "./context-candidate.js";
import type { ContextSearchIndex } from "./context-search-index.js";
import { retrieve, type RetrievedCandidate, type RetrieveOptions } from "./context-retriever.js";
import { buildSynonyms, expandQuery, tokenize, type Bm25Params, type SynonymIndex } from "./lexical-search.js";
import type { ClusterIndex, ContextCluster } from "./context-cluster-build.js";

export { buildClusterIndex, type ClusterIndex, type ClusterOptions, type ContextCluster } from "./context-cluster-build.js";

export interface RecallTopic {
  readonly cluster: ContextCluster;
  readonly score: number;
  readonly matches: number;
}

export interface ClusteredRetrieveOptions extends Omit<RetrieveOptions, "index" | "legacy" | "allow"> {
  readonly maxClusters?: number;
  readonly clusterRatio?: number;
  readonly rareMax?: number;
}

export interface ClusteredRetrieval {
  readonly results: readonly RetrievedCandidate[];
  readonly topics: readonly RecallTopic[];
  readonly scanned: number;
  readonly fallback: boolean;
}

export const CLUSTER_BM25: Bm25Params = { k1: 1.2, b: 0.3, fuzzyWeight: 0.45 };
const DEFAULT_SYNONYM_INDEX = buildSynonyms();
const WIDEN_STEP = 8;

export function recallTopics(
  clusters: ClusterIndex,
  query: string,
  opts: { readonly limit?: number; readonly synonyms?: SynonymIndex; readonly counts?: boolean } = {},
): readonly RecallTopic[] {
  const queryTerms = expandQuery(tokenize(query), opts.synonyms ?? DEFAULT_SYNONYM_INDEX);
  if (!queryTerms.length) return [];
  const wanted = queryTerms.map((term) => term.term);
  const tokensOf = clusters.state.tokensOf;
  const mentions = (member: ContextCandidate) => {
    const tokens = tokensOf.get(member.id);
    return Boolean(tokens && wanted.some((term) => tokens.includes(term)));
  };
  return clusters.lexical.score(queryTerms, CLUSTER_BM25)
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.ref.lastAt - a.ref.lastAt || a.ref.id.localeCompare(b.ref.id))
    .slice(0, opts.limit ?? 8)
    .map((item) => ({
      cluster: item.ref,
      score: item.score,
      matches: opts.counts === false ? 0 : item.ref.members.filter(mentions).length,
    }));
}

export function retrieveClustered(
  pool: readonly ContextCandidate[],
  index: ContextSearchIndex,
  clusters: ClusterIndex,
  opts: ClusteredRetrieveOptions,
): ClusteredRetrieval {
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 24;
  const maxClusters = opts.maxClusters ?? 4;
  const ratio = opts.clusterRatio ?? 0.5;
  const ranked = recallTopics(clusters, opts.query, { limit: maxClusters + WIDEN_STEP * 2, counts: false, ...(opts.synonyms ? { synonyms: opts.synonyms } : {}) });
  const best = ranked[0]?.score ?? 0;
  const chosen = ranked.filter((topic, i) => i < maxClusters && topic.score >= best * ratio);
  const selected = new Set<ContextCluster>(chosen.map((topic) => topic.cluster));
  for (const token of new Set(tokenize(opts.query))) {
    for (const id of index.lexical.rareDocs(token, opts.rareMax ?? 8)) {
      const cluster = clusters.clusterOf.get(id);
      if (cluster) selected.add(cluster);
    }
  }
  const base = { ...opts, limit, index };
  const topics = ranked.slice(0, Math.max(maxClusters, 8));
  let next = chosen.length;
  for (;;) {
    const allow = new Set([...selected].flatMap((cluster) => cluster.members.map((member) => member.id)));
    if (allow.size) {
      const results = retrieve(pool, { ...base, allow });
      if (results.length >= limit || next >= ranked.length) {
        if (results.length >= limit) return { results, topics, scanned: allow.size, fallback: false };
        return completeFromClusters(pool, base, results, limit, topics);
      }
    } else if (next >= ranked.length) {
      return { results: retrieve(pool, base), topics, scanned: index.candidates.length, fallback: true };
    }
    for (const topic of ranked.slice(next, next + WIDEN_STEP)) selected.add(topic.cluster);
    next += WIDEN_STEP;
  }
}

function completeFromClusters(
  pool: readonly ContextCandidate[], base: RetrieveOptions & { readonly index: ContextSearchIndex; readonly limit: number },
  results: readonly RetrievedCandidate[], limit: number, topics: readonly RecallTopic[],
): ClusteredRetrieval {
  const seen = new Set(results.map((item) => item.candidate.id));
  const rest = retrieve(pool, base).filter((item) => !seen.has(item.candidate.id));
  const floor = results.reduce((min, item) => Math.min(min, item.retrievalScore), Infinity);
  const tail = rest.slice(0, limit - results.length).map((item) => ({ ...item, retrievalScore: Math.min(item.retrievalScore, floor * 0.99) }));
  return { results: [...results, ...tail], topics, scanned: base.index.candidates.length, fallback: tail.length > 0 };
}

export interface TopicSummary {
  readonly id: string;
  readonly label: string;
  readonly size: number;
  readonly scopes: number;
  readonly score: number;
  readonly matches: number;
}

export function topicSummary(topic: RecallTopic): TopicSummary {
  const { cluster } = topic;
  return { id: cluster.id, label: cluster.label, size: cluster.members.length, scopes: cluster.scopes, score: topic.score, matches: topic.matches };
}

export function formatRecallTopics(topics: readonly TopicSummary[], max = 5): string {
  if (!topics.length) return "";
  return "@recall[argomenti]: " + topics.slice(0, max)
    .map((topic) => `${topic.label} (${topic.size}${topic.scopes > 1 ? `, ${topic.scopes} sessioni` : ""})`)
    .join(" · ");
}
