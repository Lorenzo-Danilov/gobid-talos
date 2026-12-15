import type { GraphDiagram, GraphEdge, GraphNode } from "./model.js";
import { mermaidWidth } from "./text.js";

const ROUNDED = new Set(["round", "stadium", "circle", "double-circle", "cylinder", "start", "end"]);
const MIN_BOX = 8;

function labelOf(node: GraphNode | undefined, id: string): string[] {
  if (node?.shape === "start") return ["●"];
  if (node?.shape === "end") return ["◉"];
  const parts = (node?.label ?? [id]).map(part => part.trim()).filter(Boolean);
  const lines = parts.length ? parts : [id];
  return node?.shape === "diamond" ? ["◇ " + lines[0], ...lines.slice(1)] : lines;
}

function fitCells(text: string, width: number): string {
  if (mermaidWidth(text) <= width) return text;
  let out = "";
  for (const char of text) {
    if (mermaidWidth(out + char) > width - 1) break;
    out += char;
  }
  return out + "…";
}

function wrapWords(text: string, width: number): string[] {
  const rows: string[] = [];
  let row = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = row ? row + " " + word : word;
    if (mermaidWidth(next) <= width) { row = next; continue; }
    if (row) rows.push(row);
    row = mermaidWidth(word) <= width ? word : fitCells(word, width);
  }
  if (row) rows.push(row);
  return rows.length ? rows : [""];
}

function box(node: GraphNode | undefined, id: string, width: number, branches: boolean): string[] {
  const inner = Math.max(1, width - 4);
  const rows = labelOf(node, id).flatMap(line => wrapWords(line, inner));
  const size = Math.max(...rows.map(mermaidWidth));
  const [tl, tr, bl, br] = ROUNDED.has(node?.shape ?? "rect") ? ["╭", "╮", "╰", "╯"] : ["┌", "┐", "└", "┘"];
  const bottom = branches ? bl + "─┬" + "─".repeat(size) + br : bl + "─".repeat(size + 2) + br;
  return [tl + "─".repeat(size + 2) + tr, ...rows.map(row => "│ " + row + " ".repeat(size - mermaidWidth(row)) + " │"), bottom];
}

function arrow(edge: GraphEdge, last: boolean): string {
  const line = edge.stroke === "dotted" ? "┄" : edge.stroke === "thick" ? "━" : "─";
  return `  ${last ? "└" : "├"}${line}${edge.label ? edge.label + line : ""}► `;
}

export function graphTree(diagram: GraphDiagram, maxWidth: number): string[] | null {
  if (maxWidth < MIN_BOX + 6) return null;
  const nodes = new Map(diagram.nodes.map(node => [node.id, node]));
  const children = new Map<string, GraphEdge[]>();
  const incoming = new Set<string>();
  for (const edge of diagram.edges) {
    children.set(edge.from, [...(children.get(edge.from) ?? []), edge]);
    if (edge.from !== edge.to) incoming.add(edge.to);
  }
  const drawn = new Set<string>();
  const block = (id: string, width: number): string[] => {
    drawn.add(id);
    const edges = (children.get(id) ?? []).filter(edge => edge.to !== id);
    const out = box(nodes.get(id), id, width, edges.length > 0);
    const only = edges.length === 1 ? edges[0]! : null;
    if (only && !drawn.has(only.to)) {
      const line = only.stroke === "dotted" ? "┆" : only.stroke === "thick" ? "┃" : "│";
      out.push("  " + line + (only.label ? " " + fitCells(only.label, Math.max(4, width - 4)) : ""), "  ▼", ...block(only.to, width));
      return out;
    }
    edges.forEach((edge, index) => {
      const last = index === edges.length - 1;
      const head = arrow(edge, last);
      const pad = mermaidWidth(head);
      const room = width - pad;
      const seen = drawn.has(edge.to) || room < MIN_BOX;
      const sub = seen ? [fitCells("↪ " + labelOf(nodes.get(edge.to), edge.to).join(" · "), Math.max(4, room))] : block(edge.to, room);
      const attach = seen ? 0 : 1;
      const through = "  │" + " ".repeat(pad - 3);
      const after = last ? " ".repeat(pad) : through;
      sub.forEach((row, at) => out.push((at === attach ? head : at < attach ? through : after) + row));
    });
    return out;
  };
  const rows: string[] = [];
  const roots = [...diagram.nodes.filter(node => !incoming.has(node.id)), ...diagram.nodes];
  for (const root of roots) {
    if (drawn.has(root.id)) continue;
    if (rows.length) rows.push("");
    rows.push(...block(root.id, maxWidth));
  }
  return rows;
}
