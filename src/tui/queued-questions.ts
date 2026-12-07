import { tr } from "./i18n.js";
import { fitLine, padLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { PLAIN_QUEUE_STYLE, type QueueStyle } from "./queue-screen.js";
import type { ScreenKey } from "./terminal-screen.js";

interface PendingQuestion {
  readonly title: string;
  readonly options: readonly string[];
  readonly finish: (answer: string | null) => void;
  index: number;
  text: string;
  cursor: number;
  offset: number;
}

export class QueuedQuestions {
  private readonly pending: PendingQuestion[] = [];
  private hitRows = new Map<number, number>();
  focused = false;
  constructor(private readonly changed: () => void) {}
  get count(): number { return this.pending.length; }

  enqueue(title: string, options: readonly string[] = [], signal?: AbortSignal): Promise<string | null> {
    if (signal?.aborted) return Promise.resolve(null);
    return new Promise(resolve => {
      const question: PendingQuestion = {
        title, options: [...options], index: 0, text: "", cursor: 0, offset: 0,
        finish: answer => {
          signal?.removeEventListener("abort", abort);
          const index = this.pending.indexOf(question);
          if (index < 0) return;
          this.pending.splice(index, 1);
          if (index === 0) this.focused = false;
          resolve(answer);
          this.changed();
        },
      };
      const abort = (): void => question.finish(null);
      this.pending.push(question);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      else this.changed();
    });
  }

  open(): void { if (this.count) { this.focused = true; this.changed(); } }
  hide(): void { this.focused = false; this.changed(); }
  clear(): void { for (const question of [...this.pending]) question.finish(null); }

  paste(text: string): void {
    const q = this.pending[0];
    if (!q || !this.focused) return;
    const clean = plainText(text).replace(/[\r\n\t]+/g, " ");
    q.index = q.options.length;
    q.text = q.text.slice(0, q.cursor) + clean + q.text.slice(q.cursor);
    q.cursor += clean.length;
    q.offset = -1;
    this.changed();
  }

  key(text: string, key: ScreenKey): void {
    const q = this.pending[0];
    if (!q || !this.focused) return;
    if (key.name === "escape" || key.meta && key.name === "down") { this.hide(); return; }
    if (key.name === "delete" || text === "\x1d" || key.ctrl && key.name === "]") { q.finish(null); return; }
    if (key.name === "return" || key.name === "enter") {
      const answer = q.options[q.index] ?? q.text.trim();
      if (answer) q.finish(answer);
      return;
    }
    if (key.name === "pageup" || key.name === "pagedown") {
      q.offset = Math.max(0, q.offset + (key.name === "pageup" ? -3 : 3));
    } else if (key.name === "up" || key.name === "down" || key.name === "tab") {
      const delta = key.name === "up" || key.shift ? -1 : 1;
      q.index = (q.index + delta + q.options.length + 1) % (q.options.length + 1);
      q.offset = -1;
    } else if (key.ctrl && key.name === "a" || key.name === "home") q.cursor = 0;
    else if (key.ctrl && key.name === "e" || key.name === "end") q.cursor = q.text.length;
    else if (key.name === "left") q.cursor = Math.max(0, q.cursor - 1);
    else if (key.name === "right") q.cursor = Math.min(q.text.length, q.cursor + 1);
    else if (key.ctrl && key.name === "u") { q.text = q.text.slice(q.cursor); q.cursor = 0; }
    else if (key.ctrl && key.name === "k") q.text = q.text.slice(0, q.cursor);
    else if (key.name === "backspace" && q.cursor) {
      q.text = q.text.slice(0, q.cursor - 1) + q.text.slice(q.cursor); q.cursor--;
    } else if (text && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(text)) { this.paste(text); return; }
    this.changed();
  }

  click(row: number): void {
    if (!this.pending.length) return;
    if (!this.focused) { this.open(); return; }
    const index = this.hitRows.get(row);
    const question = this.pending[0];
    if (index === undefined || !question) return;
    question.index = index;
    question.offset = -1;
    this.changed();
  }

  render(columns: number, maxRows: number, style: QueueStyle = PLAIN_QUEUE_STYLE) {
    this.hitRows.clear();
    const width = Math.max(4, columns - 1);
    const heading = fitLine(style.muted("  • " + tr("Richieste in coda", "Queued follow-up inputs")), width);
    if (!this.count) return { lines: [] as string[], cursorRow: 0, cursorCol: 1 };
    if (!this.focused) return {
      lines: [heading,
        fitLine(style.heading("    ? " + (this.count === 1 ? tr("1 domanda", "1 question") : tr("{count} domande", "{count} questions", { count: this.count }))), width),
        fitLine(style.muted("      " + tr("Shift+← per rispondere", "Shift+← to answer")), width)],
      cursorRow: 0, cursorCol: 1,
    };
    const q = this.pending[0]!;
    const bodyWidth = Math.max(2, width - 4);
    const body = wrapText(plainText(q.title), bodyWidth, true).map(row => style.heading("  " + row));
    body.push("");
    const ranges: { start: number; end: number; index: number }[] = [];
    let selectedRow = 0, selectedEnd = 0, cursorCol = 3;
    [...q.options, tr("Altro", "Other")].forEach((option, index) => {
      const start = body.length;
      const prefix = `${index === q.index ? "›" : " "} ${index + 1}. `;
      const available = Math.max(1, width - terminalWidth(prefix) - 2);
      if (index === q.index) selectedRow = body.length;
      if (index === q.options.length && index === q.index) {
        let start = 0;
        while (start < q.cursor && terminalWidth(q.text.slice(start, q.cursor)) >= available) start++;
        cursorCol = 2 + terminalWidth(prefix) + terminalWidth(q.text.slice(start, q.cursor));
        body.push(" " + style.heading(prefix) + (style.text ?? style.selected)(fitLine(q.text.slice(start) || option, available)));
      } else {
        for (const [part, row] of wrapText(plainText(option), available, true).entries()) {
          body.push(" " + (index === q.index ? (text: string) => style.selected(padLine(text, width - 2)) : style.muted)((part ? " ".repeat(prefix.length) : prefix) + row));
        }
      }
      ranges.push({ start, end: body.length, index });
      if (index === q.index) selectedEnd = body.length;
    });
    const shortcuts = tr("Click / ↑↓ scegli · Invio invia · Canc salta · Alt+↓ prompt", "Click / ↑↓ select · Enter submit · Del skip · Alt+↓ main prompt");
    const footer = wrapText(shortcuts, bodyWidth, true).map(row => style.muted("  " + row));
    const page = Math.max(1, maxRows - footer.length - 2);
    if (q.offset < 0) q.offset = Math.max(0, Math.min(selectedRow, selectedEnd - page));
    q.offset = Math.min(q.offset, Math.max(0, body.length - page));
    for (const range of ranges) {
      for (let row = Math.max(range.start, q.offset); row < Math.min(range.end, q.offset + page); row++) {
        this.hitRows.set(row - q.offset + 1, range.index);
      }
    }
    const background = (row: string): string => {
      const content = fitLine(row, width - 1);
      const padded = content + " ".repeat(Math.max(0, width - 1 - terminalWidth(content)));
      if (style.panel) return " " + style.panel(padded);
      return " " + "\x1b[48;5;236m" + padded.replace(/\x1b\[0m/g, "\x1b[0m\x1b[48;5;236m") + "\x1b[0m";
    };
    const lines = [heading, ...body.slice(q.offset, q.offset + page).map(background), ...footer.map(background)];
    return { lines, cursorRow: Math.max(1, Math.min(selectedRow - q.offset + 1, lines.length - footer.length - 1)),
      cursorCol: Math.min(width, cursorCol + 1) };
  }
}
