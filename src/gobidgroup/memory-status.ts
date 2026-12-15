import { RoomMemory, type RoomRecord } from "./room-memory.js";
import { filesOf } from "./room-graph.js";

export interface MemoryFrontierNode {
  readonly id: string;
  readonly level: number;
  readonly label: string;
  readonly terms: readonly string[];
  readonly rooms: number;
  readonly recent: boolean;
}

export interface MemoryStatus {
  readonly rooms: number;
  readonly nodes: number;
  readonly frontier: readonly MemoryFrontierNode[];
  readonly indexTokens: number;
  readonly graph: {
    readonly files: number;
    readonly edges: number;
  };
}

const DEFAULT_LIMIT = 6;

export function memoryStatus(
  sessionDir: string,
  scopeId: string,
  opts: { readonly limit?: number; readonly fanout?: number } = {},
): MemoryStatus | null {
  let mem: RoomMemory;
  try {
    mem = opts.fanout ? RoomMemory.open(sessionDir, scopeId, opts.fanout) : RoomMemory.open(sessionDir, scopeId);
  } catch {
    return null;
  }
  if (!mem.count()) return null;

  const all = mem.all();
  const byId = new Map(all.map((r) => [r.room, r]));
  const frontier = mem.frontier();
  const limit = Math.max(1, opts.limit ?? DEFAULT_LIMIT);
  const shown = frontier.slice(-limit);
  const last = frontier[frontier.length - 1];

  const files = new Set<string>();
  let edges = 0;
  for (const record of all) {
    if (record.level !== 0) continue;
    for (const file of filesOf(record)) {
      files.add(file);
      edges += 1;
    }
  }

  return {
    rooms: all.filter((r) => r.level === 0).length,
    nodes: all.length,
    frontier: shown.map((record) => ({
      id: record.room,
      level: record.level,
      label: record.title,
      terms: record.terms.slice(0, 6),
      rooms: countLeafRooms(record, byId),
      recent: record.room === last?.room,
    })),
    indexTokens: Math.ceil(mem.indexBlock().length / 4),
    graph: { files: files.size, edges },
  };
}

function countLeafRooms(record: RoomRecord, byId: ReadonlyMap<string, RoomRecord>, seen = new Set<string>()): number {
  if (record.level === 0) return 1;
  if (seen.has(record.room)) return 0;
  seen.add(record.room);
  let total = 0;
  for (const childId of record.children) {
    const child = byId.get(childId);
    total += child ? countLeafRooms(child, byId, seen) : 1;
  }
  return total;
}
