import { sanitizeText } from "../core/text-sanitize.js";
import { terminalWidth, truncateCells } from "./terminal-text.js";

const GAP = "  ";
const FIRST_MIN = 16;

export function cliTable(rows: readonly (readonly string[])[], width: number): readonly string[] {
  const clean = rows.map(row => row.map(cell => sanitizeText(cell)));
  const widths = (clean[0] ?? []).map((_, column) => Math.max(...clean.map(row => terminalWidth(row[column] ?? ""))));
  const others = widths.slice(1).reduce((sum, value) => sum + value + GAP.length, 0);
  const first = Math.min(widths[0] ?? 0, Math.max(FIRST_MIN, width - others));
  return clean.map(row => row.map((cell, column) => {
    if (column === 0) { const text = truncateCells(cell, first); return text + " ".repeat(Math.max(0, first - terminalWidth(text))); }
    return " ".repeat(Math.max(0, widths[column]! - terminalWidth(cell))) + cell;
  }).join(GAP).trimEnd());
}

export function wantsHelp(argv: readonly string[]): boolean {
  return argv[0] === "help" || argv.includes("--help") || argv.includes("-h");
}
