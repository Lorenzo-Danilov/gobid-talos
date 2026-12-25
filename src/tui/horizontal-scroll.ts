import { terminalWidth } from "./terminal-text.js";

const PARTS = /(\x1b\[[0-9;:]*m|\x1b\][\s\S]*?(?:\x07|\x1b\\))/g;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const HORIZONTAL_STEP = 8;

export function sliceCells(line: string, offset: number, width: number): string {
  if (width <= 0) return "";
  const end = offset + width;
  let out = "", cell = 0;
  for (const part of line.split(PARTS)) {
    if (part.startsWith("\x1b")) { if (cell < end) out += part; continue; }
    for (const { segment } of graphemes.segment(part)) {
      const size = terminalWidth(segment), next = cell + size;
      if (cell >= offset && next <= end) out += segment;
      else if (next > offset && cell < end) out += " ".repeat(Math.min(next, end) - Math.max(cell, offset));
      cell = next;
      if (cell >= end) break;
    }
  }
  return out + "\x1b[0m\x1b]8;;\x1b\\";
}

export function horizontalWheel(button: number): -1 | 0 | 1 {
  if (!(button & 64)) return 0;
  if (button & 2) return button & 1 ? 1 : -1;
  return button & 4 ? (button & 1 ? 1 : -1) : 0;
}

export class HorizontalOffset {
  private value = 0;
  private limit = 0;
  get offset(): number { return this.value; }
  get scrollable(): boolean { return this.limit > 0; }
  fit(contentWidth: number, width: number): number {
    this.limit = Math.max(0, contentWidth - width);
    this.value = Math.min(this.value, this.limit);
    return this.value;
  }
  move(cells: number): boolean {
    const next = Math.max(0, Math.min(this.limit, this.value + cells)), changed = next !== this.value;
    this.value = next;
    return changed;
  }
  reset(): void { this.value = 0; }
}
