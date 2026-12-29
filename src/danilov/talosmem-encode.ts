import type { ContextCandidate } from "./context-candidate.js";
import { tokenize } from "./lexical-search.js";
import { encodeSections } from "./talosmem-format.js";

export const S = { Meta: 0, Terms: 1, Ids: 2, Fingerprints: 3, Payload: 4, Node: 5, Flags: 6, Created: 7, Used: 8, NodeTerms: 9, NodeTf: 10, PostOffsets: 11, PostNodes: 12, PostTf: 13, Clusters: 14, ClusterOffsets: 15, ClusterMembers: 16, CentroidOffsets: 17, CentroidClusters: 18, CentroidTf: 19, ClusterLength: 20, EdgeOffsets: 21, EdgeTargets: 22, EdgeWeights: 23, Extra: 24 } as const;
export const NODE_FIELDS = 6;
export const F = { PayloadOffset: 0, PayloadLength: 1, Cluster: 2, TermOffset: 3, TermCount: 4, DocLength: 5 } as const;

export interface KeyMeta {
  readonly signature: string;
  readonly horizon: number;
  readonly prunedAt: number;
  readonly createdAt: number;
}

export interface ClusterMeta {
  readonly label: string;
  readonly terms: readonly string[];
  readonly scopes: number;
  readonly lastAt: number;
}

export interface NodeInput {
  readonly candidate: ContextCandidate;
  readonly tokens: readonly string[];
  readonly cluster: number;
  readonly created: number;
  readonly used: number;
  readonly keep: boolean;
  readonly fingerprint: string;
}

export interface KeyInput {
  readonly meta: KeyMeta;
  readonly nodes: readonly NodeInput[];
  readonly clusters: readonly ClusterMeta[];
  readonly edges: readonly (readonly [string, string, number])[];
  readonly pending: readonly (readonly [string, string])[];
  readonly subjects: readonly (readonly [string, number])[];
}

export function centroidTerms(memberTerms: Iterable<Iterable<string>>, cluster: Pick<ClusterMeta, "terms" | "label">): Map<string, number> {
  const tf = new Map<string, number>();
  for (const terms of memberTerms) for (const term of terms) tf.set(term, 1);
  for (const term of [...cluster.terms, ...tokenize(cluster.label)]) tf.set(term, (tf.get(term) ?? 0) + 1);
  return tf;
}

export function encodeKey(input: KeyInput): Buffer {
  const order = input.nodes.map((_, i) => i).sort((a, b) => input.nodes[a]!.cluster - input.nodes[b]!.cluster || a - b);
  const nodes = order.map((i) => input.nodes[i]!);
  const index = new Map(nodes.map((node, i) => [node.candidate.id, i]));

  const vocabulary = new Set<string>();
  for (const node of nodes) for (const token of node.tokens) vocabulary.add(token);
  for (const cluster of input.clusters) for (const term of [...cluster.terms, ...tokenize(cluster.label)]) vocabulary.add(term);
  const terms = [...vocabulary].sort();
  const termId = new Map(terms.map((term, i) => [term, i]));

  const payloads: Buffer[] = [];
  const node = new Uint32Array(nodes.length * NODE_FIELDS);
  const flags = new Uint8Array(nodes.length);
  const created = new Float64Array(nodes.length);
  const used = new Float64Array(nodes.length);
  const nodeTerms: number[] = [];
  const nodeTf: number[] = [];
  const postings: number[][] = terms.map(() => []);
  const postingTf: number[][] = terms.map(() => []);
  let payloadAt = 0;
  for (const [i, item] of nodes.entries()) {
    const payload = Buffer.from(JSON.stringify(item.candidate), "utf8");
    payloads.push(payload);
    const tf = new Map<number, number>();
    for (const token of item.tokens) { const id = termId.get(token)!; tf.set(id, (tf.get(id) ?? 0) + 1); }
    const sorted = [...tf].sort((a, b) => a[0] - b[0]);
    const base = i * NODE_FIELDS;
    node[base + F.PayloadOffset] = payloadAt;
    node[base + F.PayloadLength] = payload.length;
    node[base + F.Cluster] = item.cluster;
    node[base + F.TermOffset] = nodeTerms.length;
    node[base + F.TermCount] = sorted.length;
    node[base + F.DocLength] = item.tokens.length;
    for (const [id, count] of sorted) {
      nodeTerms.push(id); nodeTf.push(Math.min(count, 0xffff));
      postings[id]!.push(i); postingTf[id]!.push(Math.min(count, 0xffff));
    }
    flags[i] = item.keep ? 1 : 0;
    created[i] = item.created;
    used[i] = item.used;
    payloadAt += payload.length;
  }

  const clusterOffsets = new Uint32Array(input.clusters.length + 1);
  const members: number[] = [];
  const centroid: number[][] = terms.map(() => []);
  const centroidTf: number[][] = terms.map(() => []);
  const clusterLength = new Uint32Array(input.clusters.length);
  const byCluster: number[][] = input.clusters.map(() => []);
  for (const [i, item] of nodes.entries()) byCluster[item.cluster]!.push(i);
  for (const [c, cluster] of input.clusters.entries()) {
    clusterOffsets[c] = members.length;
    members.push(...byCluster[c]!);
    const tf = centroidTerms(byCluster[c]!.map((i) => nodes[i]!.tokens), cluster);
    let length = 0;
    for (const [term, count] of [...tf].sort((a, b) => termId.get(a[0])! - termId.get(b[0])!)) {
      const id = termId.get(term)!;
      centroid[id]!.push(c); centroidTf[id]!.push(count);
      length += count;
    }
    clusterLength[c] = length;
  }
  clusterOffsets[input.clusters.length] = members.length;

  const adjacency: Map<number, number>[] = nodes.map(() => new Map());
  for (const [a, b, weight] of input.edges) {
    const x = index.get(a), y = index.get(b);
    if (x === undefined || y === undefined || x === y) continue;
    adjacency[x]!.set(y, Math.max(adjacency[x]!.get(y) ?? 0, weight));
    adjacency[y]!.set(x, Math.max(adjacency[y]!.get(x) ?? 0, weight));
  }
  const edgeOffsets = new Uint32Array(nodes.length + 1);
  const targets: number[] = [];
  const weights: number[] = [];
  for (const [i, edges] of adjacency.entries()) {
    edgeOffsets[i] = targets.length;
    for (const [target, weight] of [...edges].sort((a, b) => a[0] - b[0])) { targets.push(target); weights.push(Math.round(weight * 100)); }
  }
  edgeOffsets[nodes.length] = targets.length;

  return encodeSections([
    JSON.stringify(input.meta),
    JSON.stringify(terms),
    JSON.stringify(nodes.map((item) => item.candidate.id)),
    JSON.stringify(nodes.map((item) => item.fingerprint)),
    new Uint8Array(Buffer.concat(payloads)),
    node, flags, created, used,
    Uint32Array.from(nodeTerms), Uint16Array.from(nodeTf),
    ...csr(postings, postingTf),
    JSON.stringify(input.clusters),
    clusterOffsets, Uint32Array.from(members),
    ...csr(centroid, centroidTf),
    clusterLength,
    edgeOffsets, Uint32Array.from(targets), Uint8Array.from(weights),
    JSON.stringify({ pending: input.pending, subjects: input.subjects }),
  ]);
}

function csr(lists: readonly number[][], values: readonly number[][]): [Uint32Array, Uint32Array, Uint16Array] {
  const offsets = new Uint32Array(lists.length + 1);
  let total = 0;
  for (const [i, list] of lists.entries()) { offsets[i] = total; total += list.length; }
  offsets[lists.length] = total;
  const flat = new Uint32Array(total);
  const tf = new Uint16Array(total);
  for (const [i, list] of lists.entries()) { flat.set(list, offsets[i]); tf.set(values[i]!, offsets[i]); }
  return [offsets, flat, tf];
}
