import type { ContextCandidate } from "./context-candidate.js";

interface Node { next: Map<string, number>; fail: number; ids: string[] }
export interface CandidateNeighbor { readonly candidate: ContextCandidate; readonly weight: number }

export class CandidateLinks {
  private readonly byId: ReadonlyMap<string, ContextCandidate>;
  private readonly edges = new Map<string, Map<string, number>>();
  private readonly castles = new Map<string, string[]>();

  constructor(candidates: readonly ContextCandidate[]) {
    this.byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const nodes: Node[] = [{ next: new Map(), fail: 0, ids: [] }];
    for (const candidate of candidates) {
      let state = 0;
      const key = candidate.id.toLowerCase();
      for (let i = 0; i < key.length; i++) {
        const ch = key[i]!;
        let next = nodes[state]!.next.get(ch);
        if (next === undefined) {
          next = nodes.length; nodes[state]!.next.set(ch, next);
          nodes.push({ next: new Map(), fail: 0, ids: [] });
        }
        state = next;
      }
      if (candidate.id) nodes[state]!.ids.push(candidate.id);
      const castle = prefix(candidate.id);
      if (castle) {
        const group = this.castles.get(castle) ?? [];
        group.push(candidate.id); this.castles.set(castle, group);
      }
      for (const id of candidate.links) this.link(candidate.id, id, 0.68);
    }
    const queue = [...nodes[0]!.next.values()];
    for (let i = 0; i < queue.length; i++) {
      const state = queue[i]!;
      for (const [ch, next] of nodes[state]!.next) {
        let fail = nodes[state]!.fail;
        while (fail && !nodes[fail]!.next.has(ch)) fail = nodes[fail]!.fail;
        nodes[next]!.fail = nodes[fail]!.next.get(ch) ?? 0;
        nodes[next]!.ids.push(...nodes[nodes[next]!.fail]!.ids);
        queue.push(next);
      }
    }
    for (const candidate of candidates) {
      const text = (candidate.summary + " " + candidate.body + " " + candidate.terms.join(" ")).toLowerCase();
      let state = 0;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        while (state && !nodes[state]!.next.has(ch)) state = nodes[state]!.fail;
        state = nodes[state]!.next.get(ch) ?? 0;
        for (const id of nodes[state]!.ids) {
          const start = i - id.length + 1;
          if (!/[a-z0-9_]/i.test(text[start - 1] ?? "") && !/[a-z0-9_]/i.test(text[i + 1] ?? "")) {
            this.link(candidate.id, id, 0.52);
          }
        }
      }
    }
  }

  neighbors(id: string): readonly CandidateNeighbor[] {
    const weights = new Map(this.edges.get(id));
    for (const neighbor of this.castles.get(prefix(id)) ?? []) {
      if (neighbor !== id && !weights.has(neighbor)) weights.set(neighbor, 0.18);
    }
    return [...weights].flatMap(([key, weight]) => {
      const candidate = this.byId.get(key);
      return candidate ? [{ candidate, weight }] : [];
    });
  }

  explicit(id: string): readonly CandidateNeighbor[] {
    return [...this.edges.get(id) ?? []].flatMap(([key, weight]) => {
      const candidate = this.byId.get(key);
      return candidate ? [{ candidate, weight }] : [];
    });
  }

  private link(a: string, b: string, weight: number): void {
    if (a === b || !this.byId.has(a) || !this.byId.has(b)) return;
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const edges = this.edges.get(from) ?? new Map<string, number>();
      edges.set(to, Math.max(edges.get(to) ?? 0, weight));
      this.edges.set(from, edges);
    }
  }
}

function prefix(id: string): string { return id.includes("/") ? id.slice(0, id.indexOf("/")) : ""; }
