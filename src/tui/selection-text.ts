import type { ScrollbackLine } from "./native-scrollback.js";
import { plainText, terminalWidth } from "./terminal-text.js";

export interface TextPoint { readonly row: number; readonly cell: number }
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function entryIndex(rows: readonly ScrollbackLine[], entry: ScrollbackLine | undefined): number {
  if (!entry) return -1;
  const same = rows.indexOf(entry);
  return same >= 0 ? same : rows.findIndex(row => row.id === entry.id && row.text === entry.text);
}

export function orderedPoints(a: TextPoint, b: TextPoint): readonly [TextPoint, TextPoint] {
  return a.row < b.row || a.row === b.row && a.cell <= b.cell ? [a, b] : [b, a];
}

export function rowCells(line: string, from: number, to: number): { readonly before: string; readonly inside: string; readonly after: string } {
  let cell = 0, before = "", inside = "", after = "";
  for (const { segment } of graphemes.segment(plainText(line))) {
    const start = cell;
    cell += terminalWidth(segment);
    if (cell <= from) before += segment; else if (start <= to) inside += segment; else after += segment;
  }
  return { before, inside, after };
}

export function rangeText(rows: readonly string[], a: TextPoint, b: TextPoint): string {
  const [start, end] = orderedPoints(a, b);
  const picked = rows.slice(start.row, end.row + 1).map((line, index) => {
    const row = start.row + index, from = row === start.row ? start.cell : 0;
    return { whole: from === 0, text: rowCells(line, from, row === end.row ? end.cell : Infinity).inside.trimEnd() };
  });
  const margin = picked.every(row => !row.whole || !row.text || row.text.startsWith(" "));
  return picked.map(row => margin && row.whole ? row.text.slice(1) : row.text).join("\n");
}
