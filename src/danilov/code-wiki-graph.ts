import { normalizeCandidate, type ContextCandidate } from "./context-candidate.js";
import { historyCandidates } from "./code-wiki-history.js";
import type { CodeMapEdge, CodeMapNode, CodeWikiState, WikiNote } from "./code-wiki-model.js";

export interface Adjacency {
  readonly out: ReadonlyMap<string, readonly CodeMapEdge[]>;
  readonly in: ReadonlyMap<string, readonly CodeMapEdge[]>;
  readonly notesOf: ReadonlyMap<string, readonly WikiNote[]>;
}

export function adjacency(state: CodeWikiState): Adjacency {
  const out = new Map<string, CodeMapEdge[]>();
  const inc = new Map<string, CodeMapEdge[]>();
  for (const edge of state.edges) {
    out.set(edge.from, [...out.get(edge.from) ?? [], edge]);
    inc.set(edge.to, [...inc.get(edge.to) ?? [], edge]);
  }
  const notesOf = new Map<string, WikiNote[]>();
  for (const note of state.notes) {
    for (const target of new Set([...note.anchors, ...note.links])) notesOf.set(target, [...notesOf.get(target) ?? [], note]);
  }
  return { out, in: inc, notesOf };
}

function nodeSummary(node: CodeMapNode): string {
  if (node.kind === "module") return `modulo ${node.label}`;
  if (node.kind === "file") return `${node.test ? "test" : "file"} ${node.file}`;
  return `${node.symbolKind ?? "simbolo"} ${node.label} (${node.file}:${node.line ?? 0})${node.exported ? "" : " interno"}`;
}

function splitTerms(text: string): string[] {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter((term) => term.length >= 2).map((term) => term.toLowerCase());
}

export function stateCandidates(state: CodeWikiState): readonly ContextCandidate[] {
  const adj = adjacency(state);
  const out: ContextCandidate[] = [];
  for (const node of state.nodes) {
    const edges = [...adj.out.get(node.id) ?? [], ...adj.in.get(node.id) ?? []];
    const links = edges.map((edge) => edge.from === node.id ? edge.to : edge.from);
    const notes = adj.notesOf.get(node.id) ?? [];
    out.push(normalizeCandidate({
      id: node.id, kind: "file", domain: "code",
      subject: node.kind === "symbol" ? `${node.label} :: ${node.file}` : node.id,
      summary: nodeSummary(node),
      body: [node.signature ?? "", ...notes.map((note) => `nota ${note.id}: ${note.title}`)].filter(Boolean).join("\n"),
      terms: [...splitTerms(node.id), ...notes.flatMap((note) => note.tags)],
      links: [...links, ...notes.map((note) => note.id)],
      createdAt: state.builtAt, trust: "high",
    }));
  }
  for (const note of state.notes) {
    out.push(normalizeCandidate({
      id: note.id, kind: "note", domain: "notes",
      subject: note.title, summary: `${note.title} -> ${note.anchors.join(", ")}`, body: note.body,
      terms: [...note.tags, ...splitTerms(note.title), ...note.anchors.flatMap(splitTerms)],
      links: [...note.anchors, ...note.links, ...(adj.notesOf.get(note.id) ?? []).map((other) => other.id)],
      createdAt: note.updatedAt, trust: "high", dependency: true,
    }));
  }
  const files = new Set(state.nodes.filter((node) => node.kind === "file").map((node) => node.id));
  return [...out, ...historyCandidates(state.history, state.base, files)];
}


const EDGE_OUT: Record<string, string> = { contains: "contiene", imports: "importa", tests: "testa" };
const EDGE_IN: Record<string, string> = { contains: "dentro", imports: "importato da", tests: "testato da" };

export function renderNote(note: WikiNote, full = true): string {
  const head = `[${note.id}] ${note.title}${note.tags.length ? `  #${note.tags.join(" #")}` : ""}`;
  const meta = `  ancore: ${note.anchors.join(", ")}${note.links.length ? ` | link: ${note.links.join(", ")}` : ""}`;
  return full ? `${head}\n${meta}\n${note.body.split("\n").map((line) => `  ${line}`).join("\n")}` : `${head}\n${meta}`;
}

export function renderNeighborhood(state: CodeWikiState, id: string, depth = 1, maxPerKind = 40): string | undefined {
  const node = state.nodes.find((item) => item.id === id);
  const note = state.notes.find((item) => item.id === id);
  if (!node && !note) return undefined;
  const adj = adjacency(state);
  const lines: string[] = [];
  if (node) {
    lines.push(`[${node.id}] ${nodeSummary(node)}`);
    if (node.signature) lines.push(`  firma: ${node.signature}`);
  } else lines.push(renderNote(note!));
  const seen = new Set([id]);
  let frontier = [id];
  for (let level = 1; level <= Math.max(1, Math.min(depth, 3)); level++) {
    const next: string[] = [];
    const groups = new Map<string, string[]>();
    for (const from of frontier) {
      const anchored = state.notes.find((item) => item.id === from);
      const pairs: [string, string][] = [
        ...(adj.out.get(from) ?? []).map((edge): [string, string] => [EDGE_OUT[edge.kind]!, edge.to]),
        ...(adj.in.get(from) ?? []).map((edge): [string, string] => [EDGE_IN[edge.kind]!, edge.from]),
        ...(anchored?.anchors ?? []).map((target): [string, string] => ["ancorata a", target]),
        ...(anchored?.links ?? []).map((target): [string, string] => ["collegata a", target]),
      ];
      for (const [label, target] of pairs) {
        if (seen.has(target)) continue;
        seen.add(target); next.push(target);
        groups.set(label, [...groups.get(label) ?? [], target]);
      }
    }
    if (!groups.size) break;
    lines.push(`passo ${level}:`);
    for (const [label, targets] of groups) {
      const shown = targets.slice(0, maxPerKind);
      lines.push(`  ${label} (${targets.length}): ${shown.join(", ")}${targets.length > shown.length ? ", ..." : ""}`);
    }
    frontier = next;
  }
  const attached = (adj.notesOf.get(id) ?? []).filter((item) => item.id !== id);
  if (attached.length) {
    lines.push("note della wiki su questo punto:");
    for (const item of attached) lines.push(renderNote(item));
  }
  return lines.join("\n");
}

export function renderWikiStatus(state: CodeWikiState, orphans: readonly WikiNote[]): string {
  const count = (kind: string) => state.nodes.filter((node) => node.kind === kind).length;
  const at = state.builtAt ? new Date(state.builtAt).toISOString().slice(0, 16).replace("T", " ") : "mai";
  return [
    `code map "${state.name}" (rev ${state.revision}, costruita ${at}${state.refreshedAt ? `, aggiornata da sola ${new Date(state.refreshedAt).toISOString().slice(0, 16).replace("T", " ")}` : ""})`,
    `  base: ${state.base}`,
    `  cartelle: ${state.roots.map((root) => root || ".").join(", ") || "nessuna"}${state.truncated ? "  [scansione troncata]" : ""}`,
    `  letture: ${state.queries.join(" | ") || "nessuna"}`,
    `  nodi: ${count("module")} moduli, ${count("file")} file, ${count("symbol")} simboli; archi: ${state.edges.length}`,
    `  wiki: ${state.notes.length} note${orphans.length ? `, ${orphans.length} senza ancora valida (${orphans.map((note) => note.id).join(", ")})` : ""}`,
  ].join("\n");
}
