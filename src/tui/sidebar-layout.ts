import { terminalWidth } from "./terminal-text.js";

export function wrapStyledLine(value: string, width: number): readonly string[] {
  if (terminalWidth(value) <= width) return [value];
  const rows: string[] = [];
  const parts = value.split(/(\x1b\[[0-9;:]*m|\x1b\][\s\S]*?(?:\x07|\x1b\\))/g);
  let row = "", used = 0, styles = "", link = "";
  const close = "\x1b[0m\x1b]8;;\x1b\\";
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (const part of parts) {
    if (part.startsWith("\x1b")) {
      row += part;
      if (part.startsWith("\x1b]8;")) link = /^\x1b\]8;;(?:\x1b\\|\x07)$/.test(part) ? "" : part;
      else styles = part === "\x1b[0m" || part === "\x1b[m" ? "" : styles + part;
      continue;
    }
    for (const { segment } of graphemes.segment(part)) {
      const size = terminalWidth(segment);
      if (used && used + size > Math.max(1, width)) {
        rows.push(row + close); row = styles + link; used = 0;
      }
      row += segment; used += size;
    }
  }
  if (row) rows.push(row + close);
  return rows;
}
