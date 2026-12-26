import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { reflowStyledLine } from "./reflow-line.js";

const RECAP_ICON = "※";
const MARGIN = "   ";

export function recapRows(rows: readonly string[], width: number): readonly string[] {
  return rows.flatMap(row => reflowStyledLine(row, width - MARGIN.length)).map(row => MARGIN + row);
}

export function recapBlock(note: string, rows: readonly string[], theme: Pick<TuiTheme, "accent" | "bold" | "muted">, width: number): readonly string[] {
  const [first = "", ...rest] = recapRows([theme.bold(tr("Riepilogo", "Recap")) + theme.muted(" · " + note), ...rows], width);
  return [` ${theme.accent(RECAP_ICON)} ${first.slice(MARGIN.length)}`, ...rest];
}
