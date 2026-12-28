import { closeSync, openSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { plainScope } from "../core/session-layout.js";
import type { MemoryEntry as ProjectMemory } from "../core/project-memory.js";
import type { MemoryEvent } from "../gobidgroup/memory-store.js";
import { GraphMemory, type Op } from "../gobidgroup/talosmem-model.js";
import { scanFrames } from "../gobidgroup/talosmem-format.js";
import { FileSource } from "../gobidgroup/talosmem-source.js";
import { talosMemOptions } from "../gobidgroup/talosmem-store.js";

export interface GraphNode { readonly id: string; readonly kind: string; readonly label: string; readonly text: string; readonly group?: number; readonly at?: number }
export interface GraphEdge { readonly from: string; readonly to: string; readonly kind: string; readonly weight?: number }
export interface GraphGroup { readonly id: number; readonly label: string }
export interface GraphPage { readonly source: "graph" | "events" | "notes" | "everything"; readonly nodes: readonly GraphNode[]; readonly edges: readonly GraphEdge[]; readonly groups: readonly GraphGroup[]; readonly total: number; readonly next?: number }
export interface GraphRange { readonly offset: number; readonly limit: number }

export const linkedNames = (body: string): readonly string[] => [...new Set([...body.matchAll(/\[\[([^\]]+)\]\]/g)].map(match => match[1]!.trim()))];

export function pageOf<T>(items: readonly T[], { offset, limit }: GraphRange): { readonly shown: readonly T[]; readonly rest: { readonly total: number; readonly next?: number } } {
  const end = offset + limit;
  return { shown: items.slice(offset, end), rest: { total: items.length, ...(end < items.length ? { next: end } : {}) } };
}

function newestGraphFile(sessions: string, chat: string): string | undefined {
  const scope = plainScope(chat);
  if (!scope) return undefined;
  let names: readonly string[];
  try { names = readdirSync(join(sessions, scope)); } catch { return undefined; }
  return names.filter(name => /^memoria-[a-f0-9]+\.talosmem$/.test(name)).map(name => join(sessions, scope, name)).sort((first, second) => statSync(second).mtimeMs - statSync(first).mtimeMs)[0];
}

export function chatGraph(sessions: string, chat: string, range: GraphRange, env: NodeJS.ProcessEnv): GraphPage | undefined {
  const path = newestGraphFile(sessions, chat);
  if (!path) return undefined;
  const file = openSync(path, "r");
  try {
    const scan = scanFrames(file);
    if (!scan?.key) return undefined;
    const graph = new GraphMemory(new FileSource(file, scan.key.offset, talosMemOptions(env).ramBytes!));
    for (const data of scan.deltas) for (const op of (JSON.parse(data.toString("utf8")) as { readonly ops: readonly Op[] }).ops) graph.apply(op);
    if (!graph.size) return undefined;
    const live = Array.from({ length: graph.indexSpace }, (_, index) => index).filter(index => graph.live(index)), { shown, rest } = pageOf(live, range);
    const nodes = shown.map((index): GraphNode => {
      const { id, kind, subject, summary, body, createdAt } = graph.candidate(index);
      return { id, kind, label: summary || subject, text: body, group: graph.cluster(index), at: createdAt };
    });
    const edges = shown.flatMap(index => graph.neighbors(index).filter(([other]) => index < other || !graph.neighbors(other).some(([back]) => back === index)).map(([other, weight]): GraphEdge => ({ from: graph.id(index), to: graph.id(other), kind: "linked", weight })));
    const used = new Set(nodes.map(node => node.group));
    return { source: "graph", nodes, edges, groups: graph.clusters.flatMap((group, id) => used.has(id) ? [{ id, label: group.label }] : []), ...rest };
  } finally { closeSync(file); }
}

export function eventsGraph(events: readonly MemoryEvent[], range: GraphRange): GraphPage {
  const { shown, rest } = pageOf(events, range);
  return { source: "events", nodes: shown.map(event => ({ id: event.id, kind: event.domain, label: event.summary || event.subject, text: event.body, at: event.createdAt })),
    edges: shown.flatMap(event => event.links.map(link => ({ from: event.id, to: link.target, kind: link.rel }))), groups: [], ...rest };
}

export function notesGraph(notes: readonly ProjectMemory[], range: GraphRange): GraphPage {
  const { shown, rest } = pageOf(notes, range);
  return { source: "notes", nodes: shown.map(note => ({ id: note.name, kind: note.type, label: note.description, text: note.body })),
    edges: shown.flatMap(note => [...linkedNames(note.body).map(to => ({ from: note.name, to, kind: "linked" })), ...(note.supersedes ?? []).map(to => ({ from: note.name, to, kind: "replaces" }))]), groups: [], ...rest };
}
