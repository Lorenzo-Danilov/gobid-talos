import type { RoomRecord } from "./room-memory.js";
import { STOP } from "./lexical-search.js";

export type RoomEdgeRel = "tocca" | "usa";
export type RoomEdgeKind = "file" | "tool";

export interface RoomEdge {
  readonly rel: RoomEdgeRel;
  readonly kind: RoomEdgeKind;
  readonly target: string;
}

const MAX_EDGES_PER_KIND = 12;

export function roomEdges(files: readonly string[], tools: readonly string[]): readonly RoomEdge[] {
  const seen = new Set<string>();
  const out: RoomEdge[] = [];
  for (const file of files.slice(0, MAX_EDGES_PER_KIND)) {
    const target = normalizeTarget(file);
    if (!target || seen.has(`f:${target}`)) continue;
    seen.add(`f:${target}`);
    out.push({ rel: "tocca", kind: "file", target });
  }
  for (const tool of tools.slice(0, MAX_EDGES_PER_KIND)) {
    const target = tool.trim();
    if (!target || seen.has(`t:${target}`)) continue;
    seen.add(`t:${target}`);
    out.push({ rel: "usa", kind: "tool", target });
  }
  return out;
}

export function edgesOf(record: RoomRecord): readonly RoomEdge[] {
  if (record.edges && record.edges.length) return record.edges;
  const files: string[] = [];
  for (const m of record.body.matchAll(/@file\[[^\]]*\]:\s*(.+)/g)) {
    const value = (m[1] ?? "").trim();
    if (value) files.push(value);
  }
  const tools: string[] = [];
  for (const m of record.body.matchAll(/@tool\[[^\]]*\]:\s*([a-zA-Z0-9_.-]+)\(/g)) {
    const value = (m[1] ?? "").trim();
    if (value) tools.push(value);
  }
  return roomEdges(files, tools);
}

export function filesOf(record: RoomRecord): readonly string[] {
  return edgesOf(record).filter((e) => e.kind === "file").map((e) => e.target);
}

export interface RoomNeighbor {
  readonly room: string;
  readonly shared: number;
  readonly via: readonly string[];
}

export class RoomGraph {
  private readonly byTarget = new Map<string, string[]>();
  private readonly byRoom = new Map<string, readonly string[]>();

  private constructor(records: readonly RoomRecord[]) {
    for (const record of records) {
      if (record.level !== 0) continue;
      const targets = filesOf(record);
      if (!targets.length) continue;
      this.byRoom.set(record.room, targets);
      for (const target of targets) {
        const list = this.byTarget.get(target);
        if (list) list.push(record.room);
        else this.byTarget.set(target, [record.room]);
      }
    }
  }

  static build(records: readonly RoomRecord[]): RoomGraph {
    return new RoomGraph(records);
  }

  targets(room: string): readonly string[] {
    return this.byRoom.get(room) ?? [];
  }

  roomsTouching(target: string): readonly string[] {
    return this.byTarget.get(normalizeTarget(target)) ?? [];
  }

  neighbors(room: string, limit = 8): readonly RoomNeighbor[] {
    const targets = this.byRoom.get(room);
    if (!targets?.length) return [];
    const hits = new Map<string, string[]>();
    for (const target of targets) {
      for (const other of this.byTarget.get(target) ?? []) {
        if (other === room) continue;
        const via = hits.get(other);
        if (via) via.push(target);
        else hits.set(other, [target]);
      }
    }
    return [...hits.entries()]
      .map(([id, via]) => ({ room: id, shared: via.length, via: [...via] }))
      .sort((a, b) => b.shared - a.shared || a.room.localeCompare(b.room))
      .slice(0, limit);
  }
}


export function affinity(a: RoomRecord, b: RoomRecord): number {
  return 0.5 * jaccard(a.terms, b.terms) + 0.5 * jaccard(filesOf(a), filesOf(b));
}

export function clusterByAffinity(
  nodes: readonly RoomRecord[],
  size: number,
): readonly (readonly RoomRecord[])[] {
  if (size < 2 || nodes.length < size) return [];
  const pool = [...nodes];
  const groups: RoomRecord[][] = [];
  while (pool.length >= size) {
    const anchor = pool[0]!;
    const chosen: RoomRecord[] = [anchor];
    const rest = pool.filter((n) => n.room !== anchor.room);
    while (chosen.length < size && rest.length) {
      let best = 0;
      let bestScore = -1;
      rest.forEach((candidate, i) => {
        const score = chosen.reduce((acc, member) => acc + affinity(member, candidate), 0) / chosen.length;
        const incumbent = rest[best]!;
        if (
          score > bestScore ||
          (score === bestScore &&
            (candidate.createdAt < incumbent.createdAt ||
              (candidate.createdAt === incumbent.createdAt && candidate.room.localeCompare(incumbent.room) < 0)))
        ) {
          best = i;
          bestScore = score;
        }
      });
      chosen.push(rest.splice(best, 1)[0]!);
    }
    const group = chosen.slice().sort((a, b) => a.createdAt - b.createdAt || a.room.localeCompare(b.room));
    groups.push(group);
    const taken = new Set(group.map((g) => g.room));
    for (let i = pool.length - 1; i >= 0; i -= 1) {
      if (taken.has(pool[i]!.room)) pool.splice(i, 1);
    }
  }
  return groups;
}

export function roomClusterLabel(group: readonly RoomRecord[]): string {
  const area = commonArea(group.flatMap((r) => filesOf(r)));
  const terms = topTerms(group, 4);
  const head = area ? `${area}` : terms.slice(0, 2).join(", ");
  const tail = terms.length ? terms.join(", ") : group[0]?.title ?? "";
  if (head && tail && head !== tail) return `${head}: ${tail}`;
  return head || tail || "gruppo";
}

export function topTerms(group: readonly RoomRecord[], limit: number): readonly string[] {
  const counts = new Map<string, number>();
  for (const record of group) {
    for (const term of new Set(record.terms)) {
      if (STOP.has(term)) continue;
      counts.set(term, (counts.get(term) ?? 0) + 1);
    }
  }
  const min = group.length >= 4 ? 2 : 1;
  return [...counts.entries()]
    .filter(([, n]) => n >= min)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([term]) => term);
}

function commonArea(files: readonly string[]): string {
  if (!files.length) return "";
  const counts = new Map<string, number>();
  for (const file of files) {
    const parts = normalizeTarget(file).split("/");
    parts.pop();
    for (let i = 1; i <= parts.length; i += 1) {
      const prefix = parts.slice(0, i).join("/");
      if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
  }
  const half = files.length / 2;
  const best = [...counts.entries()]
    .filter(([, n]) => n >= half)
    .sort((a, b) => b[0].length - a[0].length || b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return best?.[0] ?? "";
}

function jaccard(a: readonly string[], b: readonly string[]): number {
  if (!a.length && !b.length) return 0;
  const sa = new Set(a);
  const sb = new Set(b);
  let inter = 0;
  for (const value of sa) if (sb.has(value)) inter += 1;
  const union = new Set([...sa, ...sb]).size;
  return union ? inter / union : 0;
}

function normalizeTarget(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}
