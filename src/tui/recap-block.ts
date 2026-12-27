import { answerRule, type TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { renderMarkdown } from "./markdown.js";
import { reflowStyledLine } from "./reflow-line.js";

const RECAP_ICON = "※";
const MARGIN = "   ";

export const recapWidth = (width: number): number => Math.max(1, width - MARGIN.length);

export const recapRule = (theme: TuiTheme, width: number): string => answerRule(theme, width + 1);

export function recapRows(rows: readonly string[], width: number): readonly string[] {
  return rows.flatMap(row => reflowStyledLine(row, recapWidth(width))).map(row => row && MARGIN + row);
}

export function recapSection(title: string, rows: readonly string[], theme: TuiTheme, width: number): readonly string[] {
  return recapRows(["", ...renderMarkdown("## " + title, { width: recapWidth(width), theme }), ...rows], width);
}

export function recapBlock(note: string, rows: readonly string[], theme: TuiTheme, width: number): readonly string[] {
  const [first = "", ...rest] = recapRows([theme.bold(tr("Riepilogo", "Recap")) + theme.muted(" · " + note), ...rows], width);
  return [recapRule(theme, width), ` ${theme.accent(RECAP_ICON)} ${first.slice(MARGIN.length)}`, ...rest];
}
