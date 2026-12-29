import type { ContextCandidate } from "./context-candidate.js";
import type { RetrievalIndex } from "./context-retriever.js";
import { LexicalIndex } from "./lexical-index.js";
import { tokenize, type IndexedDoc } from "./lexical-search.js";

export interface ContextCluster {
  readonly id: string;
  readonly label: string;
  readonly terms: readonly string[];
  readonly members: readonly ContextCandidate[];
  readonly scopes: number;
  readonly lastAt: number;
}

export interface ClusterIndex {
  readonly clusters: readonly ContextCluster[];
  readonly clusterOf: ReadonlyMap<string, ContextCluster>;
  readonly lexical: LexicalIndex<ContextCluster>;
  readonly state: ClusterState;
}

export interface ClusterState {
  readonly options: string;
  readonly assignment: ReadonlyMap<string, string>;
  readonly tokensOf: ReadonlyMap<string, readonly string[]>;
  readonly df: ReadonlyMap<string, number>;
  readonly subjects: ReadonlyMap<string, string>;
  readonly docs: ReadonlyMap<string, IndexedDoc<ContextCluster>>;
  readonly nextId: number;
}

export interface ClusterOptions {
  readonly maxSize?: number;
  readonly signatureTerms?: number;
  readonly minShared?: number;
  readonly byFile?: boolean;
  readonly byDirectory?: boolean;
}

const DEFAULT_MAX_SIZE = 64;
const DEFAULT_SIGNATURE = 6;
const DEFAULT_MIN_SHARED = 2;
export const MIN_LINK_WEIGHT = 0.5;
export const MAX_LINK_DEGREE = 12;
const INCREMENTAL_MAX_SHARE = 0.25;

type Index = Pick<RetrievalIndex, "docs" | "links">;

interface Settings { readonly maxSize: number; readonly signatureTerms: number; readonly minShared: number; readonly byFile: boolean; readonly byDirectory: boolean }

export function buildClusterIndex(index: Index, opts: ClusterOptions = {}, previous?: ClusterIndex): ClusterIndex {
  const settings: Settings = {
    maxSize: opts.maxSize ?? DEFAULT_MAX_SIZE, signatureTerms: opts.signatureTerms ?? DEFAULT_SIGNATURE,
    minShared: opts.minShared ?? DEFAULT_MIN_SHARED, byFile: opts.byFile === true, byDirectory: opts.byDirectory === true,
  };
  const options = JSON.stringify(settings);
  if (previous?.state.options === options) {
    const next = incremental(index, settings, options, previous);
    if (next) return next;
  }
  return full(index, settings, options);
}

function full(index: Index, settings: Settings, options: string): ClusterIndex {
  const docs = index.docs;
  const n = docs.length;
  const position = new Map(docs.map((doc, i) => [doc.ref.id, i]));
  const parent = docs.map((_, i) => i);
  const size = docs.map(() => 1);
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; }
    return i;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a), rb = find(b);
    if (ra === rb || size[ra]! + size[rb]! > settings.maxSize) return;
    const [root, child] = ra < rb ? [ra, rb] : [rb, ra];
    parent[child] = root; size[root]! += size[child]!;
  };

  const strong = docs.map((doc) => strongNeighbors(index, doc.ref.id));
  const degree = strong.map((edges) => edges.length);
  for (let i = 0; i < n; i++) {
    if (degree[i]! > MAX_LINK_DEGREE) continue;
    for (const edge of strong[i]!) {
      const j = position.get(edge);
      if (j !== undefined && degree[j]! <= MAX_LINK_DEGREE) union(i, j);
    }
  }

  const bySubject = new Map<string, number>();
  const join = (key: string, i: number) => {
    const first = bySubject.get(key);
    if (first === undefined) bySubject.set(key, i);
    else union(first, i);
  };
  for (let i = 0; i < n; i++) {
    const subject = clusterSubject(docs[i]!.ref, settings);
    if (subject.length >= 3) join(subject, i);
  }
  if (settings.byDirectory) {
    for (let i = 0; i < n; i++) {
      const dir = directoryOf(subjectKey(docs[i]!.ref.subject));
      if (dir && size[find(i)]! < 4) join(`dir:${dir}`, i);
    }
  }

  const df = new Map<string, number>();
  for (const doc of docs) for (const token of new Set(doc.tokens)) df.set(token, (df.get(token) ?? 0) + 1);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const members = groups.get(root) ?? [];
    members.push(i); groups.set(root, members);
  }
  const leaders: { root: number; terms: ReadonlySet<string> }[] = [];
  const leadersByTerm = new Map<string, number[]>();
  for (const [root, members] of [...groups].sort((a, b) => a[0] - b[0])) {
    const terms = signature(members.map((i) => docs[i]!.tokens), df, n, settings.signatureTerms);
    const shared = new Map<number, number>();
    for (const term of terms) for (const leader of leadersByTerm.get(term) ?? []) shared.set(leader, (shared.get(leader) ?? 0) + 1);
    let best: number | undefined;
    let bestScore = 0;
    for (const [leader, count] of shared) {
      const target = leaders[leader]!;
      const overlap = count / Math.sqrt(Math.max(1, terms.length) * Math.max(1, target.terms.size));
      if (count >= settings.minShared && overlap >= 0.5 && overlap > bestScore && size[find(target.root)]! + members.length <= settings.maxSize) {
        best = leader; bestScore = overlap;
      }
    }
    if (best !== undefined) { union(leaders[best]!.root, root); continue; }
    const id = leaders.length;
    leaders.push({ root, terms: new Set(terms) });
    for (const term of terms) {
      const list = leadersByTerm.get(term) ?? [];
      list.push(id); leadersByTerm.set(term, list);
    }
  }

  const keys = new Map<number, string>();
  const assignment = new Map<string, string>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    let key = keys.get(root);
    if (!key) { key = `K${keys.size + 1}`; keys.set(root, key); }
    assignment.set(docs[i]!.ref.id, key);
  }
  const subjects = new Map<string, string>();
  for (const doc of docs) {
    const subject = clusterSubject(doc.ref, settings);
    if (subject.length >= 3 && !subjects.has(subject)) subjects.set(subject, assignment.get(doc.ref.id)!);
  }
  return materialize(docs, assignment, df, subjects, settings, options, keys.size + 1);
}

function incremental(index: Index, settings: Settings, options: string, previous: ClusterIndex): ClusterIndex | undefined {
  const docs = index.docs;
  const old = previous.state;
  const current = new Set(docs.map((doc) => doc.ref.id));
  const changed = docs.filter((doc) => old.tokensOf.get(doc.ref.id) !== doc.tokens);
  const removed = [...old.tokensOf.keys()].filter((id) => !current.has(id));
  if (changed.length + removed.length > Math.max(32, docs.length * INCREMENTAL_MAX_SHARE)) return undefined;

  const df = new Map(old.df);
  const adjust = (tokens: readonly string[] | undefined, delta: number) => {
    for (const token of new Set(tokens ?? [])) {
      const next = (df.get(token) ?? 0) + delta;
      if (next > 0) df.set(token, next); else df.delete(token);
    }
  };
  const assignment = new Map(old.assignment);
  const dirty = new Set<string>();
  for (const id of removed) {
    adjust(old.tokensOf.get(id), -1);
    const key = assignment.get(id);
    if (key) dirty.add(key);
    assignment.delete(id);
  }
  const sizes = new Map<string, number>();
  for (const key of assignment.values()) sizes.set(key, (sizes.get(key) ?? 0) + 1);
  const fits = (key: string | undefined): key is string => Boolean(key) && (sizes.get(key!) ?? 0) < settings.maxSize;
  const subjects = new Map(old.subjects);
  const byTerm = new Map<string, string[]>();
  const termCount = new Map(previous.clusters.map((cluster) => [cluster.id, cluster.terms.length]));
  for (const cluster of previous.clusters) for (const term of cluster.terms) {
    const list = byTerm.get(term) ?? [];
    list.push(cluster.id); byTerm.set(term, list);
  }
  let nextId = old.nextId;
  for (const doc of changed) {
    adjust(old.tokensOf.get(doc.ref.id), -1);
    adjust(doc.tokens, 1);
    const known = assignment.get(doc.ref.id);
    if (known) { dirty.add(known); continue; }
    const key = placeNew(index, doc, settings, assignment, subjects, byTerm, termCount, df, docs.length, fits) ?? `K${nextId++}`;
    assignment.set(doc.ref.id, key);
    sizes.set(key, (sizes.get(key) ?? 0) + 1);
    dirty.add(key);
    const subject = clusterSubject(doc.ref, settings);
    if (subject.length >= 3 && !subjects.has(subject)) subjects.set(subject, key);
  }
  return materialize(docs, assignment, df, subjects, settings, options, nextId, previous, dirty);
}

function placeNew(
  index: Index, doc: IndexedDoc<ContextCandidate>, settings: Settings, assignment: ReadonlyMap<string, string>,
  subjects: ReadonlyMap<string, string>, byTerm: ReadonlyMap<string, readonly string[]>, termCount: ReadonlyMap<string, number>,
  df: ReadonlyMap<string, number>, n: number, fits: (key: string | undefined) => key is string,
): string | undefined {
  const neighbors = strongNeighbors(index, doc.ref.id);
  if (neighbors.length <= MAX_LINK_DEGREE) {
    for (const id of neighbors) {
      const key = assignment.get(id);
      if (fits(key) && strongNeighbors(index, id).length <= MAX_LINK_DEGREE) return key;
    }
  }
  const subject = subjects.get(clusterSubject(doc.ref, settings));
  if (fits(subject)) return subject;
  const terms = signature([doc.tokens], df, n, settings.signatureTerms);
  const shared = new Map<string, number>();
  for (const term of terms) for (const key of byTerm.get(term) ?? []) shared.set(key, (shared.get(key) ?? 0) + 1);
  const best = [...shared]
    .filter(([key, count]) => count >= settings.minShared && fits(key)
      && count / Math.sqrt(Math.max(1, terms.length) * Math.max(1, termCount.get(key) ?? 0)) >= 0.5)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return best?.[0];
}

function materialize(
  docs: readonly IndexedDoc<ContextCandidate>[], assignment: ReadonlyMap<string, string>, df: ReadonlyMap<string, number>,
  subjects: ReadonlyMap<string, string>, settings: Settings, options: string, nextId: number,
  previous?: ClusterIndex, dirty?: ReadonlySet<string>,
): ClusterIndex {
  const grouped = new Map<string, IndexedDoc<ContextCandidate>[]>();
  for (const doc of docs) {
    const key = assignment.get(doc.ref.id)!;
    const members = grouped.get(key) ?? [];
    members.push(doc); grouped.set(key, members);
  }
  const previousById = new Map(previous?.clusters.map((cluster) => [cluster.id, cluster]));
  const clusters: ContextCluster[] = [];
  const clusterOf = new Map<string, ContextCluster>();
  const clusterDocs = new Map<string, IndexedDoc<ContextCluster>>();
  for (const [key, members] of grouped) {
    const refs = members.map((doc) => doc.ref);
    const before = dirty?.has(key) ? undefined : previousById.get(key);
    const cluster: ContextCluster = {
      id: key,
      label: before?.label ?? clusterLabel(refs),
      terms: before?.terms ?? signature(members.map((doc) => doc.tokens), df, docs.length, settings.signatureTerms),
      members: refs,
      scopes: before?.scopes ?? new Set(refs.map((ref) => ref.scopeId ?? "")).size,
      lastAt: before?.lastAt ?? refs.reduce((max, ref) => Math.max(max, ref.createdAt), 0),
    };
    clusters.push(cluster);
    for (const ref of refs) clusterOf.set(ref.id, cluster);
    const reused = before ? previous?.state.docs.get(key)?.tokens : undefined;
    clusterDocs.set(key, { ref: cluster, tokens: reused ?? centroid(members, cluster) });
  }
  return {
    clusters, clusterOf,
    lexical: new LexicalIndex([...clusterDocs.values()], (cluster) => cluster.id, previous?.lexical),
    state: {
      options, assignment, df, subjects, nextId, docs: clusterDocs,
      tokensOf: new Map(docs.map((doc) => [doc.ref.id, doc.tokens])),
    },
  };
}

export function centroid(members: readonly { readonly tokens: readonly string[] }[], cluster: Pick<ContextCluster, "terms" | "label">): string[] {
  const vocabulary = new Set<string>();
  for (const member of members) for (const token of member.tokens) vocabulary.add(token);
  return [...vocabulary, ...cluster.terms, ...tokenize(cluster.label)];
}

export function signature(tokenLists: readonly (readonly string[])[], df: ReadonlyMap<string, number>, n: number, limit: number): string[] {
  const tf = new Map<string, number>();
  for (const tokens of tokenLists) for (const token of new Set(tokens)) tf.set(token, (tf.get(token) ?? 0) + 1);
  return [...tf]
    .filter(([token]) => (df.get(token) ?? 0) < Math.max(2, n * 0.2))
    .map(([token, count]) => [token, count * Math.log(1 + n / (df.get(token) ?? 1))] as const)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([token]) => token);
}

function strongNeighbors(index: Index, id: string): string[] {
  const edges = index.links.explicit ? index.links.explicit(id) : index.links.neighbors(id);
  return edges.filter((edge) => edge.weight >= MIN_LINK_WEIGHT).map((edge) => edge.candidate.id);
}

function clusterSubject(candidate: ContextCandidate, settings: Settings): string {
  return settings.byFile ? subjectKey(candidate.subject) : candidate.subject.trim().toLowerCase();
}

function subjectKey(subject: string): string {
  const key = subject.trim().toLowerCase();
  const hash = key.indexOf("#");
  return hash > 0 && /[/.]/.test(key.slice(0, hash)) ? key.slice(0, hash) : key;
}

function directoryOf(path: string): string {
  if (!/^[\w.@-]+(\/[\w.@-]+)+$/.test(path)) return "";
  return path.slice(0, path.lastIndexOf("/"));
}

export function clusterLabel(members: readonly ContextCandidate[]): string {
  const counts = new Map<string, number>();
  for (const member of members) {
    const raw = member.subject.trim();
    const hash = raw.indexOf("#");
    const subject = hash > 0 && /[/.]/.test(raw.slice(0, hash)) ? raw.slice(0, hash) : raw;
    if (subject && !/^[a-z]{1,2}\d+$/i.test(subject)) counts.set(subject, (counts.get(subject) ?? 0) + 1);
  }
  const subject = [...counts].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0]?.[0];
  const label = subject ?? members[0]?.summary ?? members[0]?.id ?? "";
  return label.length > 60 ? label.slice(0, 59) + "…" : label;
}
