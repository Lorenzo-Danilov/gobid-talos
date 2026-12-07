import type { TuiTheme } from "./branding.js";
import { fitLine, padLine, wrapText } from "./terminal-text.js";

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
  const t = opts.theme;
  const width = Math.max(4, opts.columns - 2);
  const body = wrapText(opts.title, width - 2, true).map(line => " " + t.bold(line));
  body.push("");
  const ranges = opts.options.map((option, index) => {
    const start = body.length;
    const text = option.label + (option.detail ? ` · ${option.detail}` : "");
    const rows = wrapText(text, width - 4, true);
    for (const [part, line] of rows.entries()) {
      const prefix = part ? "    " : `${index === opts.index ? "›" : " "} ${index + 1} `;
      body.push(index === opts.index ? t.selected(padLine(prefix + line, width)) : t.muted(prefix + line));
    }
    return { start, end: body.length };
  });
  const shortcuts = width >= 58 ? "↑↓ scegli · PgUp/PgDn scorri · Invio conferma · Esc annulla"
    : "↑↓ scegli · PgUp/PgDn scorri · Invio · Esc";
  const footer = wrapText(shortcuts, width, true).map(t.muted);
  const pageSize = Math.max(1, opts.rows - footer.length - 1);
  const maxOffset = Math.max(0, body.length - pageSize);
  const offset = Math.max(0, Math.min(opts.offset, maxOffset));
  const heading = t.bold("Domanda") + (maxOffset ? t.dim(` · ${offset + 1}–${Math.min(body.length, offset + pageSize)}/${body.length}`) : "");
  const lines = [heading, ...body.slice(offset, offset + pageSize), ...footer]
    .map(line => " " + t.chatText(padLine(fitLine(line, width), width)));
  return { lines, ranges, offset, maxOffset, pageSize };
}
