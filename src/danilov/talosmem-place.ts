import type { ContextCandidate } from "./context-candidate.js";
import { clusterLabel, signature, MAX_LINK_DEGREE } from "./context-cluster-build.js";
import { idLikeWords } from "./candidate-fingerprint.js";
import type { ClusterMeta } from "./talosmem-encode.js";
import type { GraphMemory, NodeJson, Op } from "./talosmem-model.js";

export const LINK_WEIGHT = 0.68;
export const MENTION_WEIGHT = 0.52;
export const MAX_CLUSTER_SIZE = 64;
export const SIGNATURE_TERMS = 6;

export class DeltaWriter {
  readonly ops: Op[] = [];
  private readonly dirty = new Set<number>();

  constructor(private readonly model: GraphMemory) {}

  run(op: Op): void { this.model.apply(op); this.ops.push(op); }

  remove(id: string): void {
    const n = this.model.nodeOf(id);
    if (n === undefined) return;
    this.dirty.add(this.model.cluster(n));
    this.run(["d", id]);
  }

  change(candidate: ContextCandidate, tokens: readonly string[], fingerprint: string, keep: boolean): void {
    const n = this.model.nodeOf(candidate.id);
    if (n === undefined) return;
    const cluster = this.model.cluster(n);
    this.run(["r", candidate.id, { candidate, tokens, cluster, created: this.model.createdAt(n), used: this.model.usedAt(n), keep, fingerprint }]);
    this.link(candidate);
    this.dirty.add(cluster);
  }

  add(candidate: ContextCandidate, tokens: readonly string[], fingerprint: string, keep: boolean): void {
    const cluster = this.place(candidate, tokens);
    if (cluster === this.model.clusters.length) this.run(["c", cluster, { label: clusterLabel([candidate]), terms: [], scopes: 0, lastAt: 0 }]);
    const node: NodeJson = { candidate, tokens, cluster, created: candidate.createdAt, used: candidate.createdAt, keep, fingerprint };
    this.run(["n", node]);
    const subject = candidate.subject.trim().toLowerCase();
    if (subject.length >= 3 && !this.model.subjects.has(subject)) this.run(["s", subject, cluster]);
    this.link(candidate);
    this.dirty.add(cluster);
  }

  finish(): void {
    for (const c of [...this.dirty].sort((a, b) => a - b)) this.run(["c", c, this.clusterMeta(c)]);
    this.dirty.clear();
  }

  private clusterMeta(c: number): ClusterMeta {
    const members = this.model.members(c);
    if (!members.length) return { ...this.model.clusters[c]!, terms: [] };
    const words = members.map((n) => this.model.words(n));
    const refs = members.map((n) => this.model.candidate(n));
    const terms = signature(words, this.dfOf(words.flat()), this.model.size, SIGNATURE_TERMS);
    return { label: clusterLabel(refs), terms, scopes: new Set(refs.map((ref) => ref.scopeId ?? "")).size,
      lastAt: refs.reduce((max, ref) => Math.max(max, ref.createdAt), 0) };
  }

  private link(candidate: ContextCandidate): void {
    const id = candidate.id;
    for (const target of referenced(candidate)) {
      if (this.model.nodeOf(target) !== undefined) this.run(["e", id, target, candidate.links.includes(target) ? LINK_WEIGHT : MENTION_WEIGHT]);
    }
    for (const target of candidate.links) if (target !== id && this.model.nodeOf(target) === undefined) this.run(["p", target, id]);
    const waiting = this.model.pending.get(id);
    if (!waiting) return;
    for (const source of [...waiting]) if (this.model.nodeOf(source) !== undefined) this.run(["e", source, id, LINK_WEIGHT]);
    this.run(["q", id]);
  }

  private place(candidate: ContextCandidate, tokens: readonly string[]): number {
    const model = this.model;
    const fits = (c: number | undefined): c is number => {
      if (c === undefined || c >= model.clusters.length) return false;
      const size = model.members(c).length;
      return size > 0 && size < MAX_CLUSTER_SIZE;
    };
    const neighbors: number[] = [];
    for (const target of referenced(candidate)) { const n = model.nodeOf(target); if (n !== undefined) neighbors.push(n); }
    for (const source of model.pending.get(candidate.id) ?? []) { const n = model.nodeOf(source); if (n !== undefined) neighbors.push(n); }
    if (neighbors.length <= MAX_LINK_DEGREE) {
      for (const n of neighbors) if (model.neighbors(n).length <= MAX_LINK_DEGREE && fits(model.cluster(n))) return model.cluster(n);
    }
    const subject = model.subjects.get(candidate.subject.trim().toLowerCase());
    if (fits(subject)) return subject;
    const terms = signature([tokens], this.dfOf(tokens), model.size + 1, SIGNATURE_TERMS);
    if (terms.length) {
      const shared = new Map<number, number>();
      for (const term of terms) for (const c of model.clustersWithTerm(term)) shared.set(c, (shared.get(c) ?? 0) + 1);
      const best = [...shared]
        .filter(([c, count]) => count >= 2 && count / Math.sqrt(Math.max(1, terms.length) * Math.max(1, model.clusters[c]!.terms.length)) >= 0.5)
        .sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 4);
      for (const [c] of best) if (fits(c)) return c;
    }
    return model.clusters.length;
  }

  private dfOf(tokens: readonly string[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const token of tokens) {
      if (out.has(token)) continue;
      const id = this.model.termId(token);
      out.set(token, id === undefined ? 0 : this.model.df(id));
    }
    return out;
  }
}

export function placementOrder(added: readonly ContextCandidate[]): ContextCandidate[] {
  const at = new Map(added.map((candidate, i) => [candidate.id, i]));
  const adjacent = added.map(() => new Set<number>());
  for (const [i, candidate] of added.entries()) {
    for (const target of referenced(candidate)) {
      const j = at.get(target);
      if (j !== undefined && j !== i) { adjacent[i]!.add(j); adjacent[j]!.add(i); }
    }
  }
  const out: ContextCandidate[] = [];
  const seen = new Uint8Array(added.length);
  for (let start = 0; start < added.length; start++) {
    if (seen[start]) continue;
    const component = [start];
    seen[start] = 1;
    for (let k = 0; k < component.length; k++) {
      for (const j of adjacent[component[k]!]!) if (!seen[j]) { seen[j] = 1; component.push(j); }
    }
    const hub = component.reduce((best, i) => adjacent[i]!.size > adjacent[best]!.size ? i : best, component[0]!);
    const queue = [hub];
    const placed = new Set(queue);
    for (let k = 0; k < queue.length; k++) {
      for (const j of [...adjacent[queue[k]!]!].sort((a, b) => a - b)) if (!placed.has(j)) { placed.add(j); queue.push(j); }
    }
    for (const i of queue) out.push(added[i]!);
  }
  return out;
}

export function referenced(candidate: ContextCandidate): string[] {
  const ids = new Set(candidate.links);
  for (const word of idLikeWords(`${candidate.summary} ${candidate.body} ${candidate.terms.join(" ")}`)) ids.add(word);
  ids.delete(candidate.id);
  return [...ids];
}
