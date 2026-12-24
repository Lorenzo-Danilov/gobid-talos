import type { ToolCallPart } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { operationRow } from "./shell-mode.js";
import { fitLine, oneLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { runOutputSummary } from "./workflow-tool-presentation.js";
import { innerCall } from "./readable-tool-presentation.js";

const DETAIL_ROWS = 2;

export function operationFailed(wrapped: Pick<ToolCallPart, "name" | "input"> | undefined, output: string, isError?: boolean): boolean {
  if (isError) return true;
  if (!wrapped || innerCall(wrapped).name !== "workflow") return false;
  return /^[✗■]/.test(runOutputSummary(plainText(output).trim()) ?? "");
}

export function operationRows(label: string, summary: string, failed: boolean, width: number, prefix: string, theme: TuiTheme): readonly [header: string, details: readonly string[]] {
  const state = failed ? "failure" : "success", text = oneLine(plainText(summary)).trim(), paint = failed ? theme.red : theme.dim;
  const room = width - terminalWidth(plainText(label).trimEnd()) - 6;
  if (!text || terminalWidth(text) <= room) return [prefix + operationRow(label, state, width, theme, false, text ? paint(text) : ""), []];
  const rows = wrapText(text, Math.max(8, width - 4), true), shown = rows.slice(0, DETAIL_ROWS);
  if (rows.length > DETAIL_ROWS) shown[DETAIL_ROWS - 1] = fitLine(shown[DETAIL_ROWS - 1]! + " " + rows[DETAIL_ROWS]!, Math.max(8, width - 4));
  return [prefix + operationRow(label, state, width, theme), shown.map((row, index) => " " + theme.dark(index ? "   " : "└  ") + paint(row))];
}
