import { pieText } from "./pie.js";
import { layoutGraph, type PlacedNode, type Point } from "./layout.js";
import type { EdgeStroke, GraphDiagram, GraphNode, MermaidDiagram, SequenceDiagram } from "./model.js";

const UP = 1, RIGHT = 2, DOWN = 4, LEFT = 8;
const LINE_GLYPHS: Readonly<Record<number, string>> = {
  1: "│", 4: "│", 5: "│", 2: "─", 8: "─", 10: "─", 6: "┌", 12: "┐", 3: "└", 9: "┘",
  7: "├", 13: "┤", 14: "┬", 11: "┴", 15: "┼",
};
const DOTTED: Readonly<Record<string, string>> = { "│": "┆", "─": "┄" };
const THICK: Readonly<Record<string, string>> = { "│": "┃", "─": "━" };

function isWide(code: number): boolean {
  return code >= 0x1100 && (code <= 0x115f || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x1f300 && code <= 0x1faff) || (code >= 0x20000 && code <= 0x3fffd));
}

export function mermaidWidth(text: string): number {
  let width = 0;
  for (const char of text) width += isWide(char.codePointAt(0)!) ? 2 : 1;
  return width;
}

class Grid {
  readonly cells: string[][];
  readonly masks: Uint8Array;
  readonly strokes: Uint8Array;

  constructor(readonly width: number, readonly height: number) {
    this.cells = Array.from({ length: height }, () => Array<string>(width).fill(" "));
    this.masks = new Uint8Array(width * height);
    this.strokes = new Uint8Array(width * height);
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  put(x: number, y: number, char: string): void {
    if (this.inside(x, y)) this.cells[y]![x] = char;
  }

  clear(x: number, y: number): void {
    if (this.inside(x, y)) { this.cells[y]![x] = " "; this.masks[y * this.width + x] = 0; }
  }

  free(x: number, y: number): boolean {
    return this.inside(x, y) && this.cells[y]![x] === " " && this.masks[y * this.width + x] === 0;
  }

  text(x: number, y: number, value: string): void {
    let column = x;
    for (const char of value) {
      this.put(column, y, char);
      if (isWide(char.codePointAt(0)!)) { this.put(column + 1, y, ""); column += 2; } else column += 1;
    }
  }

  mark(x: number, y: number, bits: number, stroke: EdgeStroke): void {
    if (!this.inside(x, y)) return;
    const at = y * this.width + x;
    this.masks[at]! |= bits;
    const weight = stroke === "thick" ? 3 : stroke === "solid" ? 2 : 1;
    if (weight > this.strokes[at]!) this.strokes[at] = weight;
  }

  segment(a: Point, b: Point, stroke: EdgeStroke): void {
    if (a.x === b.x) {
      const step = b.y > a.y ? 1 : -1;
      for (let y = a.y; y !== b.y; y += step) {
        this.mark(a.x, y, step > 0 ? DOWN : UP, stroke);
        this.mark(a.x, y + step, step > 0 ? UP : DOWN, stroke);
      }
    } else {
      const step = b.x > a.x ? 1 : -1;
      for (let x = a.x; x !== b.x; x += step) {
        this.mark(x, a.y, step > 0 ? RIGHT : LEFT, stroke);
        this.mark(x + step, a.y, step > 0 ? LEFT : RIGHT, stroke);
      }
    }
  }

  lines(): string[] {
    return this.cells.map((row, y) => row.map((char, x) => {
      const at = y * this.width + x;
      const mask = this.masks[at]!;
      if (char !== " " || !mask) return char;
      const glyph = LINE_GLYPHS[mask] ?? "┼";
      const stroke = this.strokes[at];
      return stroke === 1 ? DOTTED[glyph] ?? glyph : stroke === 3 ? THICK[glyph] ?? glyph : glyph;
    }).join("").trimEnd());
  }
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly cx: number;
  readonly cy: number;
}

function measureTextNode(node: GraphNode): { width: number; height: number } {
  if (node.shape === "start" || node.shape === "end") return { width: 1, height: 1 };
  const widest = node.label.reduce((width, line) => Math.max(width, mermaidWidth(line)), 0);
  const divider = node.shape === "class" && node.label.length > 1 ? 1 : 0;
  const width = widest + 4;
  return { width: width % 2 ? width : width + 1, height: node.label.length + 2 + divider };
}

function boxOf(placed: PlacedNode): Box {
  const left = Math.round(placed.x - placed.width / 2);
  const top = Math.round(placed.y - placed.height / 2);
  const right = left + placed.width - 1;
  const bottom = top + placed.height - 1;
  return { left, top, right, bottom, cx: left + Math.floor((placed.width - 1) / 2), cy: top + Math.floor((placed.height - 1) / 2) };
}

function drawBox(grid: Grid, box: Box, node: GraphNode): void {
  if (node.shape === "start") { grid.put(box.left, box.top, "●"); return; }
  if (node.shape === "end") { grid.put(box.left, box.top, "◉"); return; }
  const rounded = node.shape === "round" || node.shape === "stadium" || node.shape === "circle" || node.shape === "double-circle";
  const slanted = node.shape === "diamond" || node.shape === "hexagon";
  const [tl, tr, bl, br] = rounded ? ["╭", "╮", "╰", "╯"] : slanted ? ["╱", "╲", "╲", "╱"] : ["┌", "┐", "└", "┘"];
  const horizontal = node.shape === "subroutine" || node.shape === "double-circle" ? "═" : "─";
  const vertical = node.shape === "subroutine" ? "║" : "│";
  for (let x = box.left + 1; x < box.right; x++) { grid.put(x, box.top, horizontal); grid.put(x, box.bottom, horizontal); }
  for (let y = box.top + 1; y < box.bottom; y++) {
    grid.put(box.left, y, vertical);
    grid.put(box.right, y, vertical);
    for (let x = box.left + 1; x < box.right; x++) grid.clear(x, y);
  }
  grid.put(box.left, box.top, tl); grid.put(box.right, box.top, tr); grid.put(box.left, box.bottom, bl); grid.put(box.right, box.bottom, br);
  const inner = box.right - box.left - 1;
  node.label.forEach((line, i) => {
    const isMember = node.shape === "class" && i > 0;
    const row = box.top + 1 + i + (isMember ? 1 : 0);
    const offset = isMember ? 1 : Math.floor((inner - mermaidWidth(line)) / 2);
    grid.text(box.left + 1 + offset, row, line);
  });
  if (node.shape === "class" && node.label.length > 1) {
    for (let x = box.left + 1; x < box.right; x++) grid.put(x, box.top + 2, "─");
    grid.put(box.left, box.top + 2, "├"); grid.put(box.right, box.top + 2, "┤");
  }
}

function port(box: Box, toward: Point, vertical: boolean): Point {
  if (vertical) return toward.y > box.cy ? { x: box.cx, y: box.bottom + 1 } : { x: box.cx, y: box.top - 1 };
  return toward.x > box.cx ? { x: box.right + 1, y: box.cy } : { x: box.left - 1, y: box.cy };
}

function graphText(diagram: GraphDiagram, maxWidth: number): string[] | null {
  const vertical = diagram.direction === "TB" || diagram.direction === "BT";
  const widestLabel = diagram.edges.reduce((width, edge) => Math.max(width, mermaidWidth(edge.label)), 0);
  const layout = layoutGraph(diagram, {
    measure: measureTextNode,
    rankGap: vertical ? (widestLabel ? 4 : 3) : Math.min(28, Math.max(5, widestLabel + 4)),
    nodeGap: vertical ? 3 : 1,
    dummySize: 1,
    margin: 0,
  });
  const boxes = new Map(layout.nodes.map(placed => [placed.node.id, boxOf(placed)]));
  let width = 0, height = 0;
  for (const box of boxes.values()) { width = Math.max(width, box.right + 1); height = Math.max(height, box.bottom + 1); }
  for (const edge of layout.edges) for (const point of edge.route) { width = Math.max(width, Math.round(point.x) + 1); height = Math.max(height, Math.round(point.y) + 1); }
  if (layout.edges.some(edge => edge.self)) width += 4;
  if (width + 1 > maxWidth) return null;
  const grid = new Grid(width + 1, height);
  const heads: [Point, string][] = [];
  const labels: [Point, Point, string][] = [];
  for (const placed of layout.edges) {
    const { edge } = placed;
    const from = boxes.get(edge.from)!, to = boxes.get(edge.to)!;
    if (placed.self) {
      const y = from.cy;
      grid.segment({ x: from.right + 1, y: from.top }, { x: from.right + 2, y: from.top }, edge.stroke);
      grid.segment({ x: from.right + 2, y: from.top }, { x: from.right + 2, y: Math.max(from.bottom, y + 1) }, edge.stroke);
      grid.segment({ x: from.right + 2, y: Math.max(from.bottom, y + 1) }, { x: from.right + 1, y: Math.max(from.bottom, y + 1) }, edge.stroke);
      heads.push([{ x: from.right + 1, y: Math.max(from.bottom, y + 1) }, "◄"]);
      continue;
    }
    const route = placed.route.map(point => ({ x: Math.round(point.x), y: Math.round(point.y) }));
    const start = port(from, route[1] ?? route[0]!, vertical);
    const end = port(to, route[route.length - 2] ?? route[0]!, vertical);
    const points = [start, ...route.slice(1, -1), end];
    const turns = placed.turns.map(turn => Math.floor(turn));
    if (vertical) grid.mark(start.x, start.y, start.y > from.cy ? UP : DOWN, edge.stroke);
    else grid.mark(start.x, start.y, start.x > from.cx ? LEFT : RIGHT, edge.stroke);
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i]!, b = points[i + 1]!;
      if (vertical) {
        const turn = Math.min(Math.max(turns[i] ?? a.y, Math.min(a.y, b.y)), Math.max(a.y, b.y));
        if (a.x === b.x) grid.segment(a, b, edge.stroke);
        else { grid.segment(a, { x: a.x, y: turn }, edge.stroke); grid.segment({ x: a.x, y: turn }, { x: b.x, y: turn }, edge.stroke); grid.segment({ x: b.x, y: turn }, b, edge.stroke); }
      } else {
        const turn = Math.min(Math.max(turns[i] ?? a.x, Math.min(a.x, b.x)), Math.max(a.x, b.x));
        if (a.y === b.y) grid.segment(a, b, edge.stroke);
        else { grid.segment(a, { x: turn, y: a.y }, edge.stroke); grid.segment({ x: turn, y: a.y }, { x: turn, y: b.y }, edge.stroke); grid.segment({ x: turn, y: b.y }, b, edge.stroke); }
      }
    }
    const head = edge.end === "none" ? null : edge.end === "cross" ? "✕" : edge.end === "circle" ? "○" : edge.end === "triangle" ? (vertical ? (end.y > to.cy ? "△" : "▽") : (end.x > to.cx ? "◁" : "▷"))
      : edge.end === "diamond" ? "◆" : edge.end === "diamond-open" ? "◇" : vertical ? (end.y > to.cy ? "▲" : "▼") : (end.x > to.cx ? "◄" : "►");
    if (head) heads.push([end, head]);
    if (edge.start !== "none") {
      const tail = edge.start === "triangle" ? "△" : edge.start === "diamond" ? "◆" : edge.start === "diamond-open" ? "◇" : edge.start === "circle" ? "○" : edge.start === "cross" ? "✕" : vertical ? (start.y > from.cy ? "▲" : "▼") : (start.x > from.cx ? "◄" : "►");
      heads.push([start, tail]);
    }
    if (edge.label) labels.push([start, points[1] ?? end, edge.label]);
  }
  for (const placed of layout.nodes) drawBox(grid, boxes.get(placed.node.id)!, placed.node);
  for (const [point, char] of heads) grid.put(point.x, point.y, char);
  for (const [start, next, label] of labels) {
    const size = mermaidWidth(label);
    const candidates: Point[] = vertical
      ? [{ x: start.x + 2, y: start.y }, { x: start.x + 2, y: start.y + (next.y > start.y ? 1 : -1) }, { x: start.x - size - 1, y: start.y }]
      : [{ x: start.x + 1, y: start.y - 1 }, { x: start.x + 1, y: start.y + 1 }, { x: start.x + 1, y: start.y }];
    const fits = (at: Point): boolean => {
      for (let x = at.x; x < at.x + size; x++) if (!grid.free(x, at.y)) return false;
      return at.x >= 0;
    };
    const spot = candidates.find(fits);
    if (spot) grid.text(spot.x, spot.y, label);
  }
  return grid.lines();
}

function sequenceText(diagram: SequenceDiagram, maxWidth: number): string[] | null {
  const participants = diagram.participants;
  if (!participants.length) return [];
  const index = new Map(participants.map((participant, i) => [participant.id, i]));
  const boxWidth = participants.map(participant => mermaidWidth(participant.label) + 4);
  const gaps = participants.slice(1).map((_, i) => Math.ceil(boxWidth[i]! / 2 + boxWidth[i + 1]! / 2) + 2);
  let number = 0;
  const labelled = diagram.steps.map(step => step.type === "message" && diagram.autonumber ? { ...step, label: `${++number}. ${step.label}` } : step);
  let selfExtra = 0;
  const messages = labelled.flatMap(step => step.type === "message" ? [step] : []);
  for (const message of [...messages].sort((a, b) => Math.abs(index.get(a.to)! - index.get(a.from)!) - Math.abs(index.get(b.to)! - index.get(b.from)!))) {
    const a = index.get(message.from)!, b = index.get(message.to)!;
    const need = mermaidWidth(message.label) + 4;
    if (a === b) {
      if (a < gaps.length) gaps[a] = Math.max(gaps[a]!, need + 4);
      else selfExtra = Math.max(selfExtra, need + 4);
      continue;
    }
    const [lo, hi] = a < b ? [a, b] : [b, a];
    let span = 0;
    for (let i = lo; i < hi; i++) span += gaps[i]!;
    if (span < need) gaps[hi - 1] = gaps[hi - 1]! + need - span;
  }
  const center: number[] = [Math.floor(boxWidth[0]! / 2)];
  gaps.forEach((gap, i) => center.push(center[i]! + gap));
  const lastIndex = participants.length - 1;
  const width = Math.max(center[lastIndex]! + Math.ceil(boxWidth[lastIndex]! / 2), center[lastIndex]! + selfExtra) + 1;
  if (width > maxWidth) return null;
  const rows: Grid[] = [];
  const row = (): Grid => {
    const grid = new Grid(width, 1);
    center.forEach(x => grid.put(x, 0, "│"));
    rows.push(grid);
    return grid;
  };
  const header = [new Grid(width, 1), new Grid(width, 1), new Grid(width, 1)];
  participants.forEach((participant, i) => {
    const left = center[i]! - Math.floor(boxWidth[i]! / 2);
    const right = left + boxWidth[i]! - 1;
    const [tl, tr, bl, br] = participant.actor ? ["╭", "╮", "╰", "╯"] : ["┌", "┐", "└", "┘"];
    for (let x = left; x <= right; x++) { header[0]!.put(x, 0, "─"); header[2]!.put(x, 0, "─"); }
    header[0]!.put(left, 0, tl); header[0]!.put(right, 0, tr); header[2]!.put(left, 0, bl); header[2]!.put(right, 0, br);
    header[2]!.put(center[i]!, 0, "┬");
    header[1]!.put(left, 0, "│"); header[1]!.put(right, 0, "│");
    header[1]!.text(left + 2, 0, participant.label);
  });
  for (const step of labelled) {
    if (step.type === "message") {
      const a = center[index.get(step.from)!]!, b = center[index.get(step.to)!]!;
      const line = step.dashed ? "╌" : "─";
      if (a === b) {
        const top = row(), bottom = row();
        top.put(a, 0, "├"); top.put(a + 1, 0, line); top.put(a + 2, 0, line); top.put(a + 3, 0, "┐");
        top.text(a + 5, 0, step.label);
        bottom.put(a + 1, 0, step.arrow === "open" ? line : step.arrow === "cross" ? "✕" : "◄"); bottom.put(a + 2, 0, line); bottom.put(a + 3, 0, "┘");
        continue;
      }
      const label = row(), arrow = row();
      const lo = Math.min(a, b), hi = Math.max(a, b);
      label.text(lo + Math.max(1, Math.floor((hi - lo - mermaidWidth(step.label)) / 2)), 0, step.label);
      for (let x = lo + 1; x < hi; x++) arrow.put(x, 0, line);
      arrow.put(a, 0, b > a ? "├" : "┤");
      const head = step.arrow === "open" ? line : step.arrow === "cross" ? "✕" : step.arrow === "async" ? (b > a ? "❭" : "❬") : (b > a ? "►" : "◄");
      arrow.put(b > a ? b - 1 : b + 1, 0, head);
    } else if (step.type === "note") {
      const xs = step.over.map(id => center[index.get(id) ?? 0]!);
      const text = `[ ${step.text} ]`;
      const size = mermaidWidth(text);
      const start = step.placement === "left" ? Math.min(...xs) - size - 1 : step.placement === "right" ? Math.max(...xs) + 2 : Math.round((Math.min(...xs) + Math.max(...xs)) / 2 - size / 2);
      row().text(Math.max(0, Math.min(width - size, start)), 0, text);
    } else if (step.type === "block") {
      row().text(0, 0, `┌ ${step.kind}${step.label ? ` ${step.label}` : ""}`);
    } else if (step.type === "branch") {
      row().text(0, 0, `├ ${step.kind}${step.label ? ` ${step.label}` : ""}`);
    } else {
      row().text(0, 0, "└ end");
    }
  }
  const footer = new Grid(width, 1);
  center.forEach(x => footer.put(x, 0, "╵"));
  return [...header, ...rows, footer].map(grid => grid.lines()[0]!);
}

export function renderDiagramText(diagram: MermaidDiagram, maxWidth: number): string[] | null {
  if (diagram.kind === "pie") return pieText(diagram, maxWidth);
  return diagram.kind === "sequence" ? sequenceText(diagram, maxWidth) : graphText(diagram, maxWidth);
}
