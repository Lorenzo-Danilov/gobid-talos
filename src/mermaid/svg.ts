import { pieSvg } from "./pie.js";
import { layoutGraph, type PlacedNode, type Point, type Size } from "./layout.js";
import type { EdgeMarker, GraphDiagram, GraphNode, MermaidDiagram, SequenceDiagram } from "./model.js";
import { escapeXml } from "../core/text.js";

const FONT_SIZE = 14;
const LINE_HEIGHT = 19;
const PAD_X = 14;
const PAD_Y = 9;
const STYLE = ".n{fill:#ECECFF;stroke:#9370DB;stroke-width:1.2}.e{fill:none;stroke:#333;stroke-width:1.5}.d{stroke-dasharray:4 3}.k{stroke-width:3}"
  + ".t{fill:#333}.b{font-weight:bold}.lb{fill:#fff;fill-opacity:.9}.nt{fill:#FFF5AD;stroke:#AAAA33}.ll{stroke:#999;stroke-width:1;stroke-dasharray:3 3}.fr{fill:none;stroke:#888}";

function charWidth(code: number): number {
  if (code >= 0x1100 && (code <= 0x115f || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xff00 && code <= 0xff60) || code >= 0x1f300)) return 1;
  if (code === 32) return 0.3;
  if (code === 105 || code === 108 || code === 106 || code === 46 || code === 44 || code === 58 || code === 59 || code === 39 || code === 124 || code === 33) return 0.28;
  if (code === 109 || code === 119 || code === 77 || code === 87 || code === 64) return 0.86;
  if (code >= 65 && code <= 90) return 0.66;
  return 0.55;
}

export function textWidth(text: string): number {
  let width = 0;
  for (let i = 0; i < text.length; i++) width += charWidth(text.charCodeAt(i));
  return width * FONT_SIZE;
}

const fixed = (value: number): string => (Math.round(value * 10) / 10).toString();

function measureSvgNode(node: GraphNode): Size {
  if (node.shape === "start" || node.shape === "end") return { width: 16, height: 16 };
  const widest = node.label.reduce((width, line) => Math.max(width, textWidth(line)), 0);
  const width = widest + PAD_X * 2;
  const height = node.label.length * LINE_HEIGHT + PAD_Y * 2 + (node.shape === "class" && node.label.length > 1 ? 6 : 0);
  if (node.shape === "diamond") return { width: width + height * 0.8, height: height * 1.5 };
  if (node.shape === "circle" || node.shape === "double-circle") { const size = Math.max(width, height) + (node.shape === "double-circle" ? 10 : 0); return { width: size, height: size }; }
  if (node.shape === "hexagon" || node.shape === "parallelogram" || node.shape === "asymmetric") return { width: width + height * 0.5, height };
  if (node.shape === "cylinder") return { width, height: height + 12 };
  if (node.shape === "subroutine") return { width: width + 16, height };
  return { width, height };
}

function clipToNode(node: PlacedNode, toward: Point): Point {
  const dx = toward.x - node.x;
  const dy = toward.y - node.y;
  if (!dx && !dy) return { x: node.x, y: node.y };
  const hw = node.width / 2;
  const hh = node.height / 2;
  let t: number;
  if (node.node.shape === "diamond") t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else if (node.node.shape === "circle" || node.node.shape === "double-circle" || node.node.shape === "start" || node.node.shape === "end") t = hw / Math.hypot(dx, dy);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: node.x + dx * t, y: node.y + dy * t };
}

function textBlock(lines: readonly string[], cx: number, cy: number, extraClass = ""): string {
  const top = cy - (lines.length - 1) * LINE_HEIGHT / 2;
  const spans = lines.map((line, i) => `<tspan x="${fixed(cx)}" y="${fixed(top + i * LINE_HEIGHT)}">${escapeXml(line)}</tspan>`).join("");
  return `<text class="t${extraClass}" text-anchor="middle" dominant-baseline="central">${spans}</text>`;
}

function shapeSvg(placed: PlacedNode): string {
  const { x, y, width: w, height: h, node } = placed;
  const l = x - w / 2, t = y - h / 2, r = x + w / 2, b = y + h / 2;
  const poly = (points: readonly (readonly [number, number])[]): string => `<polygon class="n" points="${points.map(([px, py]) => `${fixed(px)},${fixed(py)}`).join(" ")}"/>`;
  switch (node.shape) {
    case "start": return `<circle cx="${fixed(x)}" cy="${fixed(y)}" r="7" fill="#333"/>`;
    case "end": return `<circle cx="${fixed(x)}" cy="${fixed(y)}" r="7" fill="none" stroke="#333" stroke-width="1.5"/><circle cx="${fixed(x)}" cy="${fixed(y)}" r="4" fill="#333"/>`;
    case "round": return `<rect class="n" x="${fixed(l)}" y="${fixed(t)}" width="${fixed(w)}" height="${fixed(h)}" rx="6"/>`;
    case "stadium": return `<rect class="n" x="${fixed(l)}" y="${fixed(t)}" width="${fixed(w)}" height="${fixed(h)}" rx="${fixed(h / 2)}"/>`;
    case "circle": return `<circle class="n" cx="${fixed(x)}" cy="${fixed(y)}" r="${fixed(w / 2)}"/>`;
    case "double-circle": return `<circle class="n" cx="${fixed(x)}" cy="${fixed(y)}" r="${fixed(w / 2)}"/><circle class="n" cx="${fixed(x)}" cy="${fixed(y)}" r="${fixed(w / 2 - 5)}"/>`;
    case "diamond": return poly([[x, t], [r, y], [x, b], [l, y]]);
    case "hexagon": return poly([[l + h / 4, t], [r - h / 4, t], [r, y], [r - h / 4, b], [l + h / 4, b], [l, y]]);
    case "parallelogram": return poly([[l + h / 4, t], [r, t], [r - h / 4, b], [l, b]]);
    case "asymmetric": return poly([[l, t], [r, t], [r, b], [l, b], [l + h / 4, y]]);
    case "cylinder": return `<path class="n" d="M${fixed(l)},${fixed(t + 6)} a${fixed(w / 2)},6 0 0,0 ${fixed(w)},0 a${fixed(w / 2)},6 0 0,0 ${fixed(-w)},0 v${fixed(h - 12)} a${fixed(w / 2)},6 0 0,0 ${fixed(w)},0 v${fixed(12 - h)}"/>`;
    case "subroutine": return `<rect class="n" x="${fixed(l)}" y="${fixed(t)}" width="${fixed(w)}" height="${fixed(h)}"/><path class="e" d="M${fixed(l + 8)},${fixed(t)}v${fixed(h)}M${fixed(r - 8)},${fixed(t)}v${fixed(h)}"/>`;
    case "class": {
      const divider = node.label.length > 1 ? `<path class="e" d="M${fixed(l)},${fixed(t + PAD_Y + LINE_HEIGHT + 3)}H${fixed(r)}"/>` : "";
      return `<rect class="n" x="${fixed(l)}" y="${fixed(t)}" width="${fixed(w)}" height="${fixed(h)}"/>${divider}`;
    }
    default: return `<rect class="n" x="${fixed(l)}" y="${fixed(t)}" width="${fixed(w)}" height="${fixed(h)}"/>`;
  }
}

function nodeText(placed: PlacedNode): string {
  const { node, x, y, width, height } = placed;
  if (node.shape === "start" || node.shape === "end") return "";
  if (node.shape !== "class" || node.label.length < 2) return textBlock(node.label, x, y);
  const top = y - height / 2 + PAD_Y + LINE_HEIGHT / 2;
  const title = `<text class="t b" x="${fixed(x)}" y="${fixed(top)}" text-anchor="middle" dominant-baseline="central">${escapeXml(node.label[0]!)}</text>`;
  const members = node.label.slice(1).map((line, i) =>
    `<text class="t" x="${fixed(x - width / 2 + PAD_X)}" y="${fixed(top + (i + 1) * LINE_HEIGHT + 6)}" dominant-baseline="central">${escapeXml(line)}</text>`).join("");
  return title + members;
}

const MARKERS = "<defs>"
  + "<marker id=\"m-arrow\" viewBox=\"0 0 10 10\" refX=\"9\" refY=\"5\" markerWidth=\"8\" markerHeight=\"8\" orient=\"auto-start-reverse\"><path d=\"M0,0L10,5L0,10z\" fill=\"#333\"/></marker>"
  + "<marker id=\"m-open\" viewBox=\"0 0 10 10\" refX=\"9\" refY=\"5\" markerWidth=\"8\" markerHeight=\"8\" orient=\"auto-start-reverse\"><path d=\"M0,0L10,5L0,10\" fill=\"none\" stroke=\"#333\"/></marker>"
  + "<marker id=\"m-cross\" viewBox=\"0 0 10 10\" refX=\"5\" refY=\"5\" markerWidth=\"9\" markerHeight=\"9\" orient=\"auto-start-reverse\"><path d=\"M1,1L9,9M9,1L1,9\" stroke=\"#333\" stroke-width=\"1.5\"/></marker>"
  + "<marker id=\"m-circle\" viewBox=\"0 0 10 10\" refX=\"5\" refY=\"5\" markerWidth=\"8\" markerHeight=\"8\" orient=\"auto-start-reverse\"><circle cx=\"5\" cy=\"5\" r=\"4\" fill=\"#fff\" stroke=\"#333\"/></marker>"
  + "<marker id=\"m-triangle\" viewBox=\"0 0 12 12\" refX=\"11\" refY=\"6\" markerWidth=\"12\" markerHeight=\"12\" orient=\"auto-start-reverse\"><path d=\"M0,0L12,6L0,12z\" fill=\"#fff\" stroke=\"#333\"/></marker>"
  + "<marker id=\"m-diamond\" viewBox=\"0 0 16 10\" refX=\"15\" refY=\"5\" markerWidth=\"14\" markerHeight=\"10\" orient=\"auto-start-reverse\"><path d=\"M0,5L8,0L16,5L8,10z\" fill=\"#333\"/></marker>"
  + "<marker id=\"m-diamond-open\" viewBox=\"0 0 16 10\" refX=\"15\" refY=\"5\" markerWidth=\"14\" markerHeight=\"10\" orient=\"auto-start-reverse\"><path d=\"M0,5L8,0L16,5L8,10z\" fill=\"#fff\" stroke=\"#333\"/></marker>"
  + "</defs>";

function markerRef(marker: EdgeMarker): string | null {
  return marker === "none" ? null : `url(#m-${marker})`;
}

function pathMidpoint(points: readonly Point[]): Point {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  let remaining = length / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const segment = Math.hypot(b.x - a.x, b.y - a.y);
    if (segment >= remaining && segment > 0) return { x: a.x + (b.x - a.x) * remaining / segment, y: a.y + (b.y - a.y) * remaining / segment };
    remaining -= segment;
  }
  return points[0] ?? { x: 0, y: 0 };
}

function svgDocument(width: number, height: number, body: string): string {
  const w = fixed(Math.max(1, width)), h = fixed(Math.max(1, height));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif" font-size="${FONT_SIZE}">`
    + `<style>${STYLE}</style>${MARKERS}<rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;
}

function graphSvg(diagram: GraphDiagram): string {
  const layout = layoutGraph(diagram, { measure: measureSvgNode, rankGap: 52, nodeGap: 36, dummySize: 12, margin: 16 });
  const byId = new Map(layout.nodes.map(node => [node.node.id, node]));
  const parts: string[] = [];
  const labels: string[] = [];
  for (const placed of layout.edges) {
    const { edge } = placed;
    const from = byId.get(edge.from)!;
    const to = byId.get(edge.to)!;
    let points: Point[];
    if (placed.self) {
      const right = from.x + from.width / 2;
      points = [{ x: right, y: from.y - from.height / 4 }, { x: right + 24, y: from.y - from.height / 4 }, { x: right + 24, y: from.y + from.height / 4 }, { x: right, y: from.y + from.height / 4 }];
    } else {
      const route = placed.route;
      const inner = route.slice(1, -1);
      points = [clipToNode(from, route[1] ?? route[0]!), ...inner, clipToNode(to, route[route.length - 2] ?? route[0]!)];
    }
    const d = points.map((point, i) => `${i ? "L" : "M"}${fixed(point.x)},${fixed(point.y)}`).join("");
    const classes = `e${edge.stroke === "dotted" ? " d" : edge.stroke === "thick" ? " k" : ""}`;
    const start = markerRef(edge.start), end = markerRef(edge.end);
    parts.push(`<path class="${classes}" d="${d}"${start ? ` marker-start="${start}"` : ""}${end ? ` marker-end="${end}"` : ""}/>`);
    if (edge.label) {
      const mid = pathMidpoint(points);
      const width = textWidth(edge.label) + 8;
      labels.push(`<rect class="lb" x="${fixed(mid.x - width / 2)}" y="${fixed(mid.y - 10)}" width="${fixed(width)}" height="20"/>${textBlock([edge.label], mid.x, mid.y)}`);
    }
  }
  for (const node of layout.nodes) parts.push(shapeSvg(node), nodeText(node));
  return svgDocument(layout.width + 30, layout.height, parts.join("") + labels.join(""));
}

function sequenceSvg(diagram: SequenceDiagram): string {
  const participants = diagram.participants;
  const index = new Map(participants.map((participant, i) => [participant.id, i]));
  const boxWidth = participants.map(participant => Math.max(90, textWidth(participant.label) + PAD_X * 2));
  let widestMessage = 0;
  for (const step of diagram.steps) if (step.type === "message") widestMessage = Math.max(widestMessage, textWidth(step.label) + 40);
  const spacing = Math.max(140, widestMessage, ...boxWidth.map(width => width + 30));
  const center = participants.map((_, i) => 20 + boxWidth[0]! / 2 + i * spacing);
  const boxHeight = 38;
  const parts: string[] = [];
  let y = 20 + boxHeight + 24;
  let number = 0;
  const frames: { kind: string; label: string; top: number }[] = [];
  const left = 10;
  const right = (center[center.length - 1] ?? 0) + (boxWidth[boxWidth.length - 1] ?? 0) / 2 + 30;
  for (const step of diagram.steps) {
    if (step.type === "message") {
      const a = center[index.get(step.from) ?? 0]!, b = center[index.get(step.to) ?? 0]!;
      const label = diagram.autonumber ? `${++number}. ${step.label}` : step.label;
      const marker = step.arrow === "filled" ? "m-arrow" : step.arrow === "cross" ? "m-cross" : step.arrow === "async" ? "m-open" : null;
      const markerAttr = marker ? ` marker-end="url(#${marker})"` : "";
      const dashed = step.dashed ? " d" : "";
      if (a === b) {
        parts.push(`<path class="e${dashed}" d="M${fixed(a)},${fixed(y)}h40v22h-40"${markerAttr}/>`, `<text class="t" x="${fixed(a + 46)}" y="${fixed(y + 11)}" dominant-baseline="central">${escapeXml(label)}</text>`);
        y += 44;
      } else {
        parts.push(`<text class="t" x="${fixed((a + b) / 2)}" y="${fixed(y)}" text-anchor="middle">${escapeXml(label)}</text>`, `<path class="e${dashed}" d="M${fixed(a)},${fixed(y + 8)}H${fixed(b)}"${markerAttr}/>`);
        y += 40;
      }
    } else if (step.type === "note") {
      const xs = step.over.map(id => center[index.get(id) ?? 0]!);
      const width = Math.max(textWidth(step.text) + 20, xs.length > 1 ? Math.max(...xs) - Math.min(...xs) + 60 : 0);
      const anchor = step.placement === "left" ? Math.min(...xs) - width / 2 - 10 : step.placement === "right" ? Math.max(...xs) + width / 2 + 10 : (Math.min(...xs) + Math.max(...xs)) / 2;
      parts.push(`<rect class="nt" x="${fixed(anchor - width / 2)}" y="${fixed(y - 8)}" width="${fixed(width)}" height="30"/>`, textBlock([step.text], anchor, y + 7));
      y += 42;
    } else if (step.type === "block") {
      frames.push({ kind: step.kind, label: step.label, top: y - 10 });
      y += 28;
    } else if (step.type === "branch") {
      parts.push(`<path class="fr d" d="M${fixed(left)},${fixed(y - 10)}H${fixed(right)}"/>`, `<text class="t" x="${fixed(left + 8)}" y="${fixed(y + 6)}">[${escapeXml(step.label || step.kind)}]</text>`);
      y += 28;
    } else {
      const frame = frames.pop();
      if (frame) {
        const caption = `${frame.kind} ${frame.label}`.trim();
        parts.push(`<rect class="fr" x="${fixed(left)}" y="${fixed(frame.top)}" width="${fixed(right - left)}" height="${fixed(y - frame.top - 6)}"/>`,
          `<text class="t b" x="${fixed(left + 8)}" y="${fixed(frame.top + 16)}">${escapeXml(caption)}</text>`);
      }
      y += 12;
    }
  }
  const bottom = y + 6;
  const heads = participants.map((participant, i) => {
    const cx = center[i]!, w = boxWidth[i]!;
    const box = (top: number): string => `<rect class="n" x="${fixed(cx - w / 2)}" y="${fixed(top)}" width="${fixed(w)}" height="${boxHeight}" rx="${participant.actor ? 19 : 3}"/>${textBlock([participant.label], cx, top + boxHeight / 2)}`;
    return `<path class="ll" d="M${fixed(cx)},${fixed(20 + boxHeight)}V${fixed(bottom)}"/>${box(20)}${box(bottom)}`;
  });
  return svgDocument(right + 10, bottom + boxHeight + 20, heads.join("") + parts.join(""));
}

export function renderDiagramSvg(diagram: MermaidDiagram): string {
  if (diagram.kind === "pie") {
    const { width, height, body } = pieSvg(diagram, textWidth);
    return svgDocument(width, height, body);
  }
  return diagram.kind === "sequence" ? sequenceSvg(diagram) : graphSvg(diagram);
}
