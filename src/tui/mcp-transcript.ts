import type { ToolCallPart } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, plainText, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { jsonSummary } from "./json-summary.js";
import { fallbackArg, fallbackLabel } from "./tool-words.js";

export function mcpName(name: string): string | undefined {
  const prefixed = /^mcp__(.+?)__(.+)$/.exec(name);
  if (prefixed) return `${prefixed[1]}.${prefixed[2]}`;
  return /^[\w-]+\.[\w.-]+$/.test(name) ? name : undefined;
}

export type McpState = "running" | "ok" | "error" | "stopped";
export function mcpHeader(state: McpState, t: TuiTheme, columns: number, progress = ""): string {
  const color = state === "ok" ? t.green : state === "error" ? t.red : t.yellow;
  const label = { running: tr("Esegue", "Calling"), ok: tr("Eseguito", "Called"),
    error: tr("Errore", "Error"), stopped: tr("Fermato", "Stopped") }[state];
  return fitLine("  " + color("● ") + t.bold(label) + (progress ? t.dim(" · " + progress) : ""), Math.max(1, columns - 1));
}

export interface McpCard { readonly index: number; readonly end: number; readonly header: string }
export interface McpCardRows { getLogLine?(index: number): string | undefined; setLogLine?(index: number, text: string): void }
export function showMcpProgress(rows: McpCardRows, card: McpCard, chunk: string, t: TuiTheme, columns: number): McpCard {
  const progress = plainText(chunk).trim().split("\n").at(-1) ?? "";
  if (!progress || rows.getLogLine && rows.getLogLine(card.index) !== card.header) return card;
  const header = mcpHeader("running", t, columns, progress);
  rows.setLogLine?.(card.index, header);
  return { ...card, header };
}

function previewRows(text: string, columns: number, limit: number): string[] {
  const width = Math.max(2, columns - 5);
  const clean = plainText(text);
  const rows = wrapText(clean.slice(0, width * limit * 4), width);
  const truncated = rows.length > limit || clean.length > width * limit * 4;
  const visible = rows.slice(0, limit);
  if (truncated) visible.push(tr("… Show more", "… Show more"));
  return visible;
}

export function mcpPreview(call: ToolCallPart, t: TuiTheme, columns: number, state: McpState = "running"): string[] {
  const name = plainText(fallbackLabel(call.name)), values = fallbackArg(call.input);
  const rows = previewRows(values ? name + " · " + values : name, columns, 2);
  let offset = 0;
  return [mcpHeader(state, t, columns), ...rows.map((row, i) => {
    const end = Math.max(0, Math.min(row.length, name.length - offset));
    offset += row.length;
    const cyan = t.markdownLink ?? t.accent;
    return fitLine(t.dim(i === 0 ? "  └ " : "    ") + cyan(row.slice(0, end)) + t.dim(row.slice(end)), Math.max(1, columns - 1));
  })];
}

export function mcpOutput(output: string, isError: boolean | undefined, t: TuiTheme, columns: number): string[] {
  return previewRows(jsonSummary(plainText(output).trim()) ?? (output || tr("(nessun output)", "(no output)")), columns, 2).map(row =>
    fitLine("    " + (isError ? t.red : t.dim)(row), Math.max(1, columns - 1)));
}
