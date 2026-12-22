import type { TuiTheme } from "./branding.js";
import { inlineText, wrapInline } from "./markdown-inline.js";
import { terminalWidth } from "./terminal-text.js";
import { themeChat } from "./chat-accents.js";

export function tableCells(line: string): string[] {
  const source = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  const cells: string[] = [];
  let cell = "";
  let codeFence = "";
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === "\\" && i + 1 < source.length) { cell += ch + source[++i]; continue; }
    if (ch === "`") {
      const run = /^`+/.exec(source.slice(i))![0];
      codeFence = codeFence === run ? "" : codeFence || run;
      cell += run; i += run.length - 1; continue;
    }
    if (ch === "|" && !codeFence) { cells.push(cell.trim()); cell = ""; }
    else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

export function isTableSeparator(line: string): boolean {
  return line.includes("|") && tableCells(line).every(cell => /^:?-{3,}:?$/.test(cell));
}

export function renderTable(header: readonly string[], separator: readonly string[], rows: readonly string[][],
  width: number, theme: TuiTheme): readonly string[] {
  const count = header.length;
  const gap = 3;
  if (width < count * 6 + (count - 1) * gap) {
    return rows.flatMap((row, index) => [
      ...(index ? [""] : []),
      ...header.flatMap((label, col) => wrapInline(`**${label}**: ${row[col] ?? ""}`, width, theme)),
    ]);
  }
  const widths = header.map((label, col) => Math.max(3,
    terminalWidth(inlineText(label)), ...rows.map(row => terminalWidth(inlineText(row[col] ?? "")))));
  const budget = width - (count - 1) * gap;
  while (widths.reduce((sum, size) => sum + size, 0) > budget) {
    const largest = widths.indexOf(Math.max(...widths));
    widths[largest]!--;
  }
  const rule = widths.map(size => theme.dark("─".repeat(size))).join(" ".repeat(gap));
  const chat = themeChat(theme);
  const headRule = chat ? widths.map(size => chat.rule(size)).join(" ".repeat(gap)) : rule;
  const renderRow = (row: readonly string[], heading = false): string[] => {
    const cells = widths.map((size, col) => wrapInline(row[col] ?? "", size, theme, 0,
      heading ? s => theme.bold((theme.markdownHeading ?? theme.silver)(s)) : theme.silver));
    return Array.from({ length: Math.max(1, ...cells.map(cell => cell.length)) }, (_, line) => widths.map((size, col) => {
      const value = cells[col]![line] ?? "";
      const padding = Math.max(0, size - terminalWidth(value));
      const align = separator[col] ?? "";
      const left = !heading && align.endsWith(":") ? (align.startsWith(":") ? Math.floor(padding / 2) : padding) : 0;
      return " ".repeat(left) + value + " ".repeat(padding - left);
    }).join(" ".repeat(gap)));
  };
  const body = rows.map(row => renderRow(row)), wrapped = body.some(lines => lines.length > 1);
  return [...renderRow(header, true), headRule, ...body.flatMap((lines, index) => index && wrapped ? [rule, ...lines] : lines)];
}
