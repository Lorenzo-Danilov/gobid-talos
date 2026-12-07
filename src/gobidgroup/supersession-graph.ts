import type { ContextCandidate, ContextStatus } from "./context-candidate.js";

export interface SupersessionEdge {
  readonly older: string;
  readonly newer: string;
}

export interface SupersessionGraph {
  readonly edges: readonly SupersessionEdge[];
  readonly supersededBy: ReadonlyMap<string, string>;
  readonly superseded: ReadonlySet<string>;
}

export function buildSupersessionGraph(candidates: readonly ContextCandidate[]): SupersessionGraph {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const edges: SupersessionEdge[] = [];
  const supersededBy = new Map<string, string>();
  const superseded = new Set<string>();

  for (const c of candidates) {
    if (c.status === "superseded") superseded.add(c.id);
    if (c.supersededBy) {
      edges.push({ older: c.id, newer: c.supersededBy });
      const prev = supersededBy.get(c.id);
      if (!prev || newerThan(byId.get(c.supersededBy), byId.get(prev))) {
        supersededBy.set(c.id, c.supersededBy);
      }
      superseded.add(c.id);
    }
  }

  return { edges, supersededBy, superseded };
}

export function activeCandidates(candidates: readonly ContextCandidate[]): readonly ContextCandidate[] {
  const graph = buildSupersessionGraph(candidates);
  return candidates.filter((c) => c.status === "active" && !graph.superseded.has(c.id));
}

export function markSuperseded(candidate: ContextCandidate, newerId: string): ContextCandidate {
  return { ...candidate, status: "superseded" as ContextStatus, supersededBy: newerId };
}

export function latestOf(graph: SupersessionGraph, id: string): string {
  let current = id;
  const seen = new Set<string>([id]);
  while (graph.supersededBy.has(current)) {
    const next = graph.supersededBy.get(current)!;
    if (seen.has(next)) break;
    seen.add(next);
    current = next;
  }
  return current;
}

function newerThan(a?: ContextCandidate, b?: ContextCandidate): boolean {
  if (!a) return false;
  if (!b) return true;
  return a.createdAt > b.createdAt;
}
