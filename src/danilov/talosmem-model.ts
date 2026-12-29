import type { ContextCandidate } from "./context-candidate.js";
import { BufferSource, typedOf, type KeySource } from "./talosmem-source.js";
import { F, NODE_FIELDS, S, centroidTerms, encodeKey, type ClusterMeta, type KeyMeta, type NodeInput } from "./talosmem-encode.js";

export type Op =
  | readonly ["n", NodeJson]
  | readonly ["r", string, NodeJson]
  | readonly ["d", string]
  | readonly ["e", string, string, number]
  | readonly ["p", string, string]
  | readonly ["q", string]
  | readonly ["c", number, ClusterMeta]
  | readonly ["s", string, number]
  | readonly ["t", string, number]
  | readonly ["m", Partial<KeyMeta>];

export interface NodeJson {
  readonly candidate: ContextCandidate;
  readonly tokens: readonly string[];
  readonly cluster: number;
  readonly created: number;
  readonly used: number;
  readonly keep: boolean;
  readonly fingerprint: string;
}

interface ExtraNode {
  readonly id: string;
  readonly candidate: ContextCandidate;
  readonly terms: Uint32Array;
  readonly tf: Uint16Array;
  readonly docLength: number;
  readonly cluster: number;
  readonly created: number;
  used: number;
  readonly keep: boolean;
  readonly fingerprint: string;
}

export interface GraphClusterState extends ClusterMeta { readonly alive: boolean }

const EMPTY: ReadonlySet<number> = new Set();
const PARSED_MAX = 4096;

export class GraphMemory {
  meta: KeyMeta;
  private readonly terms: string[];
  private readonly newTerms = new Map<string, number>();
  private readonly keyTerms: number;
  private readonly keyCount: number;
  private readonly keyClusters: number;
  private readonly node: Uint32Array;
  private readonly flags: Uint8Array;
  private readonly created: Float64Array;
  private readonly used: Float64Array;
  private readonly postOffsets: Uint32Array;
  private readonly src: KeySource;
  private keyIdList?: string[];
  private keyPrintList?: string[];
  private readonly keyClusterMeta: readonly ClusterMeta[];
  private readonly clusterOffsets: Uint32Array;
  private readonly clusterMembers: Uint32Array;
  private readonly centroidOffsets: Uint32Array;
  private readonly centroidClusters: Uint32Array;
  private readonly centroidTf: Uint16Array;
  private readonly edgeOffsets: Uint32Array;

  private readonly extra: ExtraNode[] = [];
  private readonly dead = new Set<number>();
  private idMap?: Map<string, number>;
  private readonly dfDelta = new Map<number, number>();
  private readonly extraPostings = new Map<number, number[]>();
  private readonly parsed = new Map<number, ContextCandidate>();
  private totalTokens = 0;
  private keyTokens?: number;
  private liveCount = 0;

  readonly clusters: GraphClusterState[];
  private readonly clusterLength: number[];
  private clusterLengthTotal = 0;
  private liveClusters = 0;
  private readonly extraMembers = new Map<number, number[]>();
  private readonly dirty = new Map<number, Map<number, number>>();
  private readonly cdfDelta = new Map<number, number>();
  private readonly extraEdges = new Map<number, Map<number, number>>();

  readonly pending = new Map<string, Set<string>>();
  readonly subjects = new Map<string, number>();
  private signatureMap?: Map<string, Set<number>>;

  constructor(source: KeySource) {
    const s = source;
    this.src = s;
    this.meta = s.json<KeyMeta>(S.Meta);
    this.terms = s.json<string[]>(S.Terms);
    this.keyTerms = this.terms.length;
    this.node = typedOf(s.whole(S.Node), Uint32Array);
    this.flags = typedOf(s.whole(S.Flags), Uint8Array);
    this.keyCount = this.flags.length;
    this.created = typedOf(s.whole(S.Created), Float64Array);
    this.used = typedOf(s.whole(S.Used), Float64Array);
    this.postOffsets = typedOf(s.whole(S.PostOffsets), Uint32Array);
    this.keyClusterMeta = s.json<ClusterMeta[]>(S.Clusters);
    this.keyClusters = this.keyClusterMeta.length;
    this.clusterOffsets = typedOf(s.whole(S.ClusterOffsets), Uint32Array);
    this.clusterMembers = typedOf(s.whole(S.ClusterMembers), Uint32Array);
    this.centroidOffsets = typedOf(s.whole(S.CentroidOffsets), Uint32Array);
    this.centroidClusters = typedOf(s.whole(S.CentroidClusters), Uint32Array);
    this.centroidTf = typedOf(s.whole(S.CentroidTf), Uint16Array);
    this.clusterLength = Array.from(typedOf(s.whole(S.ClusterLength), Uint32Array));
    this.edgeOffsets = typedOf(s.whole(S.EdgeOffsets), Uint32Array);
    const extra = s.json<{ pending: [string, string][]; subjects: [string, number][] }>(S.Extra);
    for (const [target, source] of extra.pending) this.addPending(target, source);
    for (const [subject, cluster] of extra.subjects) this.subjects.set(subject, cluster);
    this.liveCount = this.keyCount;
    this.clusters = this.keyClusterMeta.map((meta, c) => ({ ...meta, alive: this.clusterOffsets[c + 1]! > this.clusterOffsets[c]! }));
    for (const [c, cluster] of this.clusters.entries()) {
      if (!cluster.alive) continue;
      this.liveClusters++; this.clusterLengthTotal += this.clusterLength[c]!;
    }
  }

  static empty(createdAt: number): GraphMemory {
    const key = encodeKey({ meta: { signature: "", horizon: 0, prunedAt: 0, createdAt }, nodes: [], clusters: [], edges: [], pending: [], subjects: [] });
    return new GraphMemory(new BufferSource(key, 0));
  }


  get size(): number { return this.liveCount; }
  get indexSpace(): number { return this.keyCount + this.extra.length; }
  nodeOf(id: string): number | undefined { return this.ids.get(id); }
  live(n: number): boolean { return n < this.indexSpace && !this.dead.has(n); }
  id(n: number): string { return n < this.keyCount ? this.keyIds[n]! : this.extra[n - this.keyCount]!.id; }
  fingerprint(n: number): string { return n < this.keyCount ? this.keyFingerprints[n]! : this.extra[n - this.keyCount]!.fingerprint; }
  cluster(n: number): number { return n < this.keyCount ? this.node[n * NODE_FIELDS + F.Cluster]! : this.extra[n - this.keyCount]!.cluster; }
  createdAt(n: number): number { return n < this.keyCount ? this.created[n]! : this.extra[n - this.keyCount]!.created; }
  usedAt(n: number): number { return n < this.keyCount ? this.used[n]! : this.extra[n - this.keyCount]!.used; }
  kept(n: number): boolean { return n < this.keyCount ? this.flags[n] === 1 : this.extra[n - this.keyCount]!.keep; }
  docLength(n: number): number { return n < this.keyCount ? this.node[n * NODE_FIELDS + F.DocLength]! : this.extra[n - this.keyCount]!.docLength; }
  avgDocLength(): number {
    if (this.keyTokens === undefined) {
      let sum = 0;
      for (let i = 0; i < this.keyCount; i++) sum += this.node[i * NODE_FIELDS + F.DocLength]!;
      this.keyTokens = sum;
    }
    return this.liveCount ? (this.keyTokens + this.totalTokens) / this.liveCount : 1;
  }

  private get keyIds(): string[] { return this.keyIdList ??= this.src.json<string[]>(S.Ids); }
  private get keyFingerprints(): string[] { return this.keyPrintList ??= this.src.json<string[]>(S.Fingerprints); }
  private get ids(): Map<string, number> {
    if (!this.idMap) {
      this.idMap = new Map();
      for (const [i, id] of this.keyIds.entries()) if (!this.dead.has(i)) this.idMap.set(id, i);
    }
    return this.idMap;
  }
  private get signatureIndex(): Map<string, Set<number>> {
    if (!this.signatureMap) {
      this.signatureMap = new Map();
      for (const [c, cluster] of this.clusters.entries()) if (cluster.alive) for (const term of cluster.terms) {
        const set = this.signatureMap.get(term) ?? new Set<number>();
        set.add(c); this.signatureMap.set(term, set);
      }
    }
    return this.signatureMap;
  }

  candidate(n: number): ContextCandidate {
    let candidate = this.parsed.get(n);
    if (candidate) return candidate;
    if (n >= this.keyCount) return this.extra[n - this.keyCount]!.candidate;
    const base = n * NODE_FIELDS;
    const start = this.node[base + F.PayloadOffset]!;
    candidate = JSON.parse(this.src.bytes(S.Payload, start, start + this.node[base + F.PayloadLength]!).toString("utf8")) as ContextCandidate;
    if (this.parsed.size >= PARSED_MAX) this.parsed.delete(this.parsed.keys().next().value!);
    this.parsed.set(n, candidate);
    return candidate;
  }

  termsOf(n: number): { readonly terms: Uint32Array; readonly tf: Uint16Array } {
    if (n >= this.keyCount) { const node = this.extra[n - this.keyCount]!; return { terms: node.terms, tf: node.tf }; }
    const base = n * NODE_FIELDS;
    const start = this.node[base + F.TermOffset]!, end = start + this.node[base + F.TermCount]!;
    return { terms: this.src.u32(S.NodeTerms, start, end), tf: this.src.u16(S.NodeTf, start, end) };
  }

  words(n: number): string[] { return Array.from(this.termsOf(n).terms, (id) => this.terms[id]!); }

  tokens(n: number): string[] {
    const { terms, tf } = this.termsOf(n);
    const out: string[] = [];
    for (let i = 0; i < terms.length; i++) for (let k = 0; k < tf[i]!; k++) out.push(this.terms[terms[i]!]!);
    return out;
  }

  tf(n: number, term: number): number {
    const { terms, tf } = this.termsOf(n);
    let lo = 0, hi = terms.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, value = terms[mid]!;
      if (value === term) return tf[mid]!;
      if (value < term) lo = mid + 1; else hi = mid - 1;
    }
    return 0;
  }


  termId(term: string): number | undefined {
    let lo = 0, hi = this.keyTerms - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, value = this.terms[mid]!;
      if (value === term) return mid;
      if (value < term) lo = mid + 1; else hi = mid - 1;
    }
    return this.newTerms.get(term);
  }
  term(id: number): string { return this.terms[id]!; }

  df(term: number): number {
    return (term < this.keyTerms ? this.postOffsets[term + 1]! - this.postOffsets[term]! : 0) + (this.dfDelta.get(term) ?? 0);
  }

  forEachPosting(term: number, fn: (n: number, tf: number) => void): void {
    if (term < this.keyTerms) {
      const from = this.postOffsets[term]!, to = this.postOffsets[term + 1]!;
      const nodes = this.src.u32(S.PostNodes, from, to), tf = this.src.u16(S.PostTf, from, to);
      for (let i = 0; i < nodes.length; i++) if (!this.dead.has(nodes[i]!)) fn(nodes[i]!, tf[i]!);
    }
    for (const n of this.extraPostings.get(term) ?? []) if (!this.dead.has(n)) fn(n, this.tf(n, term));
  }


  get clusterCount(): number { return this.liveClusters; }
  avgClusterLength(): number { return this.liveClusters ? this.clusterLengthTotal / this.liveClusters : 1; }
  clusterLen(c: number): number { return this.clusterLength[c] ?? 0; }

  clustersWithTerm(term: string): ReadonlySet<number> { return this.signatureIndex.get(term) ?? EMPTY; }

  members(c: number): number[] {
    const out: number[] = [];
    if (c < this.keyClusters) for (let i = this.clusterOffsets[c]!; i < this.clusterOffsets[c + 1]!; i++) {
      const n = this.clusterMembers[i]!;
      if (!this.dead.has(n)) out.push(n);
    }
    for (const n of this.extraMembers.get(c) ?? []) if (!this.dead.has(n)) out.push(n);
    return out;
  }

  forEachCentroid(term: number, fn: (c: number, tf: number) => void): void {
    if (term < this.keyTerms) {
      for (let i = this.centroidOffsets[term]!; i < this.centroidOffsets[term + 1]!; i++) {
        const c = this.centroidClusters[i]!;
        if (!this.dirty.has(c)) fn(c, this.centroidTf[i]!);
      }
    }
    for (const [c, centroid] of this.dirty) { const tf = centroid.get(term); if (tf) fn(c, tf); }
  }

  cdf(term: number): number {
    return (term < this.keyTerms ? this.centroidOffsets[term + 1]! - this.centroidOffsets[term]! : 0) + (this.cdfDelta.get(term) ?? 0);
  }


  neighbors(n: number): [number, number][] {
    const out = new Map<number, number>();
    if (n < this.keyCount) {
      const from = this.edgeOffsets[n]!, to = this.edgeOffsets[n + 1]!;
      const targets = this.src.u32(S.EdgeTargets, from, to), weights = this.src.u8(S.EdgeWeights, from, to);
      for (let i = 0; i < targets.length; i++) if (!this.dead.has(targets[i]!)) out.set(targets[i]!, weights[i]! / 100);
    }
    for (const [m, weight] of this.extraEdges.get(n) ?? []) if (!this.dead.has(m)) out.set(m, Math.max(out.get(m) ?? 0, weight));
    return [...out];
  }


  get residentBytes(): number { return this.src.residentBytes; }

  warm(share = 0.75): number {
    const budget = this.src.cacheBudget * share;
    if (!Number.isFinite(budget)) return 0;
    const recent: [number, number][] = [];
    for (let c = 0; c < this.keyClusters; c++) {
      const from = this.clusterOffsets[c]!, to = this.clusterOffsets[c + 1]!;
      if (from === to) continue;
      let at = this.keyClusterMeta[c]!.lastAt;
      for (let i = from; i < to; i++) at = Math.max(at, this.used[this.clusterMembers[i]!]!);
      recent.push([c, at]);
    }
    recent.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const chosen: (readonly [number, number, number])[][] = [];
    let bytes = 0;
    for (const [c] of recent) {
      const ranges = this.clusterRanges(c);
      const size = ranges.reduce((sum, [, from, to]) => sum + to - from, 0);
      if (bytes + size > budget) break;
      bytes += size;
      chosen.push(ranges);
    }
    for (const ranges of chosen.reverse()) for (const [section, from, to] of ranges) this.src.preload(section, from, to);
    return chosen.length;
  }

  private clusterRanges(c: number): [number, number, number][] {
    const first = this.clusterMembers[this.clusterOffsets[c]!]!, last = this.clusterMembers[this.clusterOffsets[c + 1]! - 1]!;
    const a = first * NODE_FIELDS, b = last * NODE_FIELDS;
    const termFrom = this.node[a + F.TermOffset]!, termTo = this.node[b + F.TermOffset]! + this.node[b + F.TermCount]!;
    const edgeFrom = this.edgeOffsets[first]!, edgeTo = this.edgeOffsets[last + 1]!;
    return [
      [S.Payload, this.node[a + F.PayloadOffset]!, this.node[b + F.PayloadOffset]! + this.node[b + F.PayloadLength]!],
      [S.NodeTerms, termFrom * 4, termTo * 4], [S.NodeTf, termFrom * 2, termTo * 2],
      [S.EdgeTargets, edgeFrom * 4, edgeTo * 4], [S.EdgeWeights, edgeFrom, edgeTo],
    ];
  }


  apply(op: Op): void {
    switch (op[0]) {
      case "n": this.addNode(op[1]); break;
      case "r": { const n = this.ids.get(op[1]); if (n !== undefined) this.replaceNode(n, op[2]); break; }
      case "d": { const n = this.ids.get(op[1]); if (n !== undefined) this.deleteNode(n); break; }
      case "e": { const a = this.ids.get(op[1]), b = this.ids.get(op[2]); if (a !== undefined && b !== undefined) this.addEdge(a, b, op[3]); break; }
      case "p": this.addPending(op[1], op[2]); break;
      case "q": this.pending.delete(op[1]); break;
      case "c": this.setCluster(op[1], op[2]); break;
      case "s": this.subjects.set(op[1], op[2]); break;
      case "t": { const n = this.ids.get(op[1]); if (n !== undefined) this.touch(n, op[2]); break; }
      case "m": this.meta = { ...this.meta, ...op[1] }; break;
    }
  }

  liveNodes(): NodeInput[] {
    const out: NodeInput[] = [];
    for (let n = 0; n < this.indexSpace; n++) {
      if (this.dead.has(n)) continue;
      out.push({ candidate: this.candidate(n), tokens: this.tokens(n), cluster: this.cluster(n), created: this.createdAt(n),
        used: this.usedAt(n), keep: this.kept(n), fingerprint: this.fingerprint(n) });
    }
    return out;
  }

  private addNode(input: NodeJson): number {
    const counts = new Map<number, number>();
    for (const token of input.tokens) { const id = this.ensureTerm(token); counts.set(id, (counts.get(id) ?? 0) + 1); }
    const sorted = [...counts].sort((a, b) => a[0] - b[0]);
    const n = this.indexSpace;
    this.extra.push({
      id: input.candidate.id, candidate: input.candidate, terms: Uint32Array.from(sorted, ([id]) => id),
      tf: Uint16Array.from(sorted, ([, count]) => Math.min(count, 0xffff)), docLength: input.tokens.length,
      cluster: input.cluster, created: input.created, used: input.used, keep: input.keep, fingerprint: input.fingerprint,
    });
    for (const [id] of sorted) {
      this.dfDelta.set(id, (this.dfDelta.get(id) ?? 0) + 1);
      const list = this.extraPostings.get(id) ?? [];
      list.push(n); this.extraPostings.set(id, list);
    }
    const members = this.extraMembers.get(input.cluster) ?? [];
    members.push(n); this.extraMembers.set(input.cluster, members);
    this.ids.set(input.candidate.id, n);
    this.totalTokens += input.tokens.length;
    this.liveCount++;
    return n;
  }

  private replaceNode(n: number, input: NodeJson): void {
    const edges = this.neighbors(n);
    const m = this.addNode(input);
    for (const [other, weight] of edges) this.addEdge(m, other, weight);
    this.kill(n);
  }

  private deleteNode(n: number): void {
    this.kill(n);
    if (this.ids.get(this.id(n)) === n) this.ids.delete(this.id(n));
  }

  private kill(n: number): void {
    if (this.dead.has(n)) return;
    this.dead.add(n);
    for (const id of this.termsOf(n).terms) this.dfDelta.set(id, (this.dfDelta.get(id) ?? 0) - 1);
    this.totalTokens -= this.docLength(n);
    this.liveCount--;
    this.parsed.delete(n);
  }

  private addEdge(a: number, b: number, weight: number): void {
    if (a === b) return;
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const edges = this.extraEdges.get(x) ?? new Map<number, number>();
      edges.set(y, Math.max(edges.get(y) ?? 0, weight));
      this.extraEdges.set(x, edges);
    }
  }

  private addPending(target: string, source: string): void {
    const sources = this.pending.get(target) ?? new Set<string>();
    sources.add(source); this.pending.set(target, sources);
  }

  private touch(n: number, at: number): void {
    if (n < this.keyCount) this.used[n] = at;
    else this.extra[n - this.keyCount]!.used = at;
  }

  private setCluster(c: number, meta: ClusterMeta): void {
    if (c === this.clusters.length) {
      this.clusters.push({ ...meta, alive: false });
      this.clusterLength.push(0);
      this.dirty.set(c, new Map());
    }
    const before = this.dirty.get(c) ?? this.keyCentroid(c);
    const wasAlive = this.clusters[c]!.alive;
    for (const term of before.keys()) this.cdfDelta.set(term, (this.cdfDelta.get(term) ?? 0) - 1);
    if (wasAlive) { this.liveClusters--; this.clusterLengthTotal -= this.clusterLength[c]!; this.indexSignature(c, this.clusters[c]!.terms, -1); }
    const members = this.members(c);
    const tf = centroidTerms(members.map((n) => this.words(n)), meta);
    const centroid = new Map<number, number>();
    let length = 0;
    if (members.length) for (const [term, count] of tf) { centroid.set(this.ensureTerm(term), count); length += count; }
    for (const term of centroid.keys()) this.cdfDelta.set(term, (this.cdfDelta.get(term) ?? 0) + 1);
    this.dirty.set(c, centroid);
    this.clusterLength[c] = length;
    this.clusters[c] = { ...meta, alive: members.length > 0 };
    if (members.length) { this.liveClusters++; this.clusterLengthTotal += length; this.indexSignature(c, meta.terms, 1); }
  }

  private indexSignature(c: number, terms: readonly string[], delta: 1 | -1): void {
    if (!this.signatureMap) return;
    for (const term of terms) {
      const set = this.signatureIndex.get(term) ?? new Set<number>();
      if (delta > 0) set.add(c); else set.delete(c);
      if (set.size) this.signatureIndex.set(term, set); else this.signatureIndex.delete(term);
    }
  }

  private keyCentroid(c: number): Map<number, number> {
    if (c >= this.keyClusters) return new Map();
    const members: string[][] = [];
    for (let i = this.clusterOffsets[c]!; i < this.clusterOffsets[c + 1]!; i++) members.push(this.words(this.clusterMembers[i]!));
    const out = new Map<number, number>();
    for (const [term, count] of centroidTerms(members, this.keyClusterMeta[c]!)) out.set(this.termId(term)!, count);
    return out;
  }

  private ensureTerm(term: string): number {
    let id = this.termId(term);
    if (id === undefined) { id = this.terms.length; this.terms.push(term); this.newTerms.set(term, id); }
    return id;
  }
}
