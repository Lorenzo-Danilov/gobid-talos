import { isDeepStrictEqual } from "node:util";
import type { MemoryEvent } from "./memory-store.js";
import type { RoomRecord } from "./room-memory.js";

interface Scoped<T> { readonly scopeId: string; readonly value: T }

export function packetEventsWithoutMirrors(
  events: readonly Scoped<MemoryEvent>[], rooms: readonly Scoped<RoomRecord>[],
): readonly Scoped<MemoryEvent>[] {
  const key = (scope: string, id: string): string => JSON.stringify([scope, id]);
  const displayed = new Map(rooms.map(r => [key(r.scopeId, r.value.room), r.value]));
  const linked = new Set<string>();
  for (const { scopeId, value } of events) for (const link of value.links) {
    const separator = link.target.indexOf("::");
    linked.add(separator < 0 ? key(scopeId, link.target)
      : key(link.target.slice(0, separator), link.target.slice(separator + 2)));
  }
  return events.filter(({ scopeId, value: e }) => {
    if (e.domain !== "rooms" || !["room.closed", "rollup.created"].includes(e.type)
      || e.links.length || linked.has(key(scopeId, e.id))) return true;
    const room = displayed.get(key(scopeId, e.subject));
    return !room || e.summary !== room.title || e.body !== room.body
      || e.createdAt !== room.createdAt || !isDeepStrictEqual(e.terms, room.terms)
      || !isDeepStrictEqual(e.payload, { room });
  });
}
