import { escapeXml } from "../core/text.js";
import { MermaidSyntaxError, type PieDiagram } from "./model.js";
import { mermaidWidth } from "./text.js";

const COLORS = ["#9370DB", "#4C9F70", "#E0A030", "#D9534F", "#3A87C8", "#8C6D46", "#C06CA8", "#5F7D8C", "#A3B83A", "#46B1A8"];
const SLICE = /^("[^"]*"|'[^']*'|[^:"']+?)\s*:\s*(\d+(?:\.\d+)?|\.\d+)$/;
const RADIUS = 120, LEGEND_ROW = 24;

export function parsePie(lines: readonly string[]): PieDiagram {
  let title = "", showData = false;
  const slices: { label: string; value: number }[] = [];
  for (const raw of lines) {
    let line = raw.replace(/^pie\b\s*/i, "");
    if (/^showData\b/i.test(line)) { showData = true; line = line.replace(/^showData\s*/i, ""); }
    if (!line || /^acc(?:Title|Descr)\b/.test(line)) continue;
    const heading = /^title\s+(.+)$/i.exec(line), slice = SLICE.exec(line);
    if (heading) title = heading[1]!.trim();
    else if (slice) slices.push({ label: slice[1]!.replace(/^(["'])(.*)\1$/, "$2").trim(), value: Number(slice[2]) });
    else throw new MermaidSyntaxError(`invalid pie line: ${line.slice(0, 60)}`);
  }
  const drawn = slices.filter(slice => slice.value > 0 && Number.isFinite(slice.value));
  if (!drawn.length) throw new MermaidSyntaxError("pie without values");
  return { kind: "pie", title, showData, slices: drawn };
}

const totalOf = (diagram: PieDiagram): number => diagram.slices.reduce((sum, slice) => sum + slice.value, 0);
const percent = (share: number): string => (Math.round(share * 1000) / 10).toString() + "%";

function fitted(text: string, width: number): string {
  if (mermaidWidth(text) <= width) return text + " ".repeat(width - mermaidWidth(text));
  let out = "";
  for (const char of text) {
    if (mermaidWidth(out + char) > width - 1) break;
    out += char;
  }
  return out + "…" + " ".repeat(Math.max(0, width - 1 - mermaidWidth(out)));
}

export function pieText(diagram: PieDiagram, maxWidth: number): string[] | null {
  const total = totalOf(diagram), amounts = diagram.slices.map(slice => percent(slice.value / total) + (diagram.showData ? ` (${slice.value})` : ""));
  const tail = Math.max(...amounts.map(mermaidWidth));
  const label = Math.min(Math.max(...diagram.slices.map(slice => mermaidWidth(slice.label))), Math.max(4, Math.floor(maxWidth / 3)));
  const room = Math.min(40, maxWidth - label - tail - 2);
  if (room < 4) return null;
  const largest = Math.max(...diagram.slices.map(slice => slice.value));
  const rows = diagram.slices.map((slice, index) => `${fitted(slice.label, label)} ${"█".repeat(Math.max(1, Math.round(slice.value / largest * room))).padEnd(room, "░")} ${amounts[index]!.padStart(tail)}`);
  return [...(diagram.title ? [fitted(diagram.title, maxWidth).trimEnd()] : []), ...rows];
}

export function pieSvg(diagram: PieDiagram, textWidth: (text: string) => number): { readonly width: number; readonly height: number; readonly body: string } {
  const total = totalOf(diagram), top = diagram.title ? 54 : 24, cx = 24 + RADIUS, cy = top + RADIUS;
  const point = (share: number): string => `${(cx + RADIUS * Math.sin(share * 2 * Math.PI)).toFixed(2)},${(cy - RADIUS * Math.cos(share * 2 * Math.PI)).toFixed(2)}`;
  const legendX = cx + RADIUS + 30, captions = diagram.slices.map(slice => `${slice.label} · ${percent(slice.value / total)}${diagram.showData ? ` (${slice.value})` : ""}`);
  const height = Math.max(top + RADIUS * 2, top + diagram.slices.length * LEGEND_ROW) + 24;
  const width = Math.max(legendX + 26 + Math.max(...captions.map(textWidth)) + 24, textWidth(diagram.title) + 48);
  let start = 0;
  const parts = diagram.slices.map((slice, index) => {
    const from = start, color = COLORS[index % COLORS.length]!, share = slice.value / total, legendY = top + index * LEGEND_ROW;
    start = Math.min(1, start + share);
    const shape = share > 0.9999 ? `<circle cx="${cx}" cy="${cy}" r="${RADIUS}" fill="${color}"/>`
      : `<path d="M${cx},${cy}L${point(from)}A${RADIUS},${RADIUS} 0 ${share > 0.5 ? 1 : 0} 1 ${point(start)}Z" fill="${color}" stroke="#fff" stroke-width="1.5"/>`;
    return shape + `<rect x="${legendX}" y="${legendY}" width="16" height="16" fill="${color}"/><text class="t" x="${legendX + 26}" y="${legendY + 8}" dominant-baseline="central">${escapeXml(captions[index]!)}</text>`;
  });
  const title = diagram.title ? `<text class="t b" x="24" y="30">${escapeXml(diagram.title)}</text>` : "";
  return { width, height, body: title + parts.join("") };
}
