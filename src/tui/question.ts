import type { TuiTheme } from "./branding.js";
import { wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { themePanel, filledRow, ink } from "./panel-kit.js";

export function renderQuestion(question: string, theme: TuiTheme, columns: number): string {
  return "\n" + wrapText(question, Math.max(2, columns - 5), true).map((line, index) =>
    (index === 0 ? theme.accent("  ? ") : "    ") + theme.silver(line)).join("\n") + "\n";
}

export interface QuestionChoiceOptions {
  readonly title: string;
  readonly options: readonly { label: string; detail: string }[];
  readonly index: number;
  readonly offset: number;
  readonly columns: number;
  readonly rows: number;
  readonly theme: TuiTheme;
}

export function renderQuestionChoices(opts: QuestionChoiceOptions) {
  const t = opts.theme, p = themePanel(t);
  const width = Math.max(4, opts.columns - 2);
  const body = wrapText(opts.title, width - 2, true).map(line => " " + t.bold(line));
  body.push("");
  const ranges = opts.options.map((option, index) => {
    const start = body.length;
    const text = option.label + (option.detail ? ` · ${option.detail}` : "");
    const rows = wrapText(text, width - 4, true);
    for (const [part, line] of rows.entries()) {
      const active = index === opts.index;
      const prefix = part ? "    " : (active ? ink(p.accent, "›") : " ") + " " + ink(active ? p.accent : p.faint, String(index + 1)) + " ";
      body.push(active ? "\x1b[1m" + prefix + ink(p.text, line) : prefix + ink(p.muted, line));
    }
    return { start, end: body.length };
  });
  const shortcuts = width >= 58 ? tr("↑↓ scegli · PgUp/PgDn scorri · Invio conferma · Esc annulla", "↑↓ select · PgUp/PgDn scroll · Enter confirm · Esc cancel")
    : tr("↑↓ scegli · PgUp/PgDn scorri · Invio · Esc", "↑↓ select · PgUp/PgDn scroll · Enter · Esc");
  const footer = wrapText(shortcuts, width - 1, true).map(line => " " + t.muted(line));
  const pageSize = Math.max(1, opts.rows - footer.length - 1);
  const maxOffset = Math.max(0, body.length - pageSize);
  const offset = Math.max(0, Math.min(opts.offset, maxOffset));
  const focused = ranges[opts.index], shown = Math.min(pageSize, body.length - offset);
  const rowIsActive = (row: number): boolean => !!focused && row >= 1 && row <= shown && offset + row - 1 >= focused.start && offset + row - 1 < focused.end;
  const heading = ink(p.accent, "◆ ") + t.bold(tr("Domanda", "Question")) + (maxOffset ? t.dim(` · ${offset + 1}–${Math.min(body.length, offset + pageSize)}/${body.length}`) : "");
  const lines = [heading, ...body.slice(offset, offset + pageSize), ...footer]
    .map((line, row) => " " + filledRow(line, width, row === 0 ? p.header : opts.index >= 0 && rowIsActive(row) ? p.focus : p.card, p.text));
  return { lines, ranges, offset, maxOffset, pageSize };
}
