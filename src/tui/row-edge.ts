import { styleBefore } from "./link-button.js";

const LAST_CELL = /([^\x1b\x07])(?:\x1b\[[0-9;:]*m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\))*$/u;
const HALF_BLOCKS = "▀▄";

export function rowEdge(row: string, column: number): string {
  const last = LAST_CELL.exec(row);
  if (!last) return "";
  const glyph = HALF_BLOCKS.includes(last[1]!) ? last[1]! : " ";
  return `\x1b[${column}G${styleBefore(row.slice(0, last.index))}${glyph}\x1b[0m`;
}
