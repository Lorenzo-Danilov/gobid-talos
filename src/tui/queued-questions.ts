import { tr } from "./i18n.js";
import { fitLine, padLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { PLAIN_QUEUE_STYLE, type QueueStyle } from "./queue-screen.js";
import type { ScreenKey } from "./terminal-screen.js";
import { joinAnswers, QUESTION_CHAT, QUESTION_SKIPPED } from "../core/user-input.js";

interface PendingQuestion {
  readonly title: string;
  readonly options: readonly string[];
  readonly multiple: boolean;
  chosen: ReadonlySet<number>;
  readonly finish: (answer: string | null) => void;
  index: number;
  text: string;
  cursor: number;
  offset: number;
}

const FIXED_CHOICES = 3;

export class QueuedQuestions {
  private readonly pending: PendingQuestion[] = [];
  private hitRows = new Map<number, number>();
  private current = 0;
  focused = false;
  constructor(private readonly changed: () => void) {}
  get count(): number { return this.pending.length; }
  get position(): number { return this.current; }

  enqueue(title: string, options: readonly string[] = [], signal?: AbortSignal, multiple = false): Promise<string | null> {
    if (signal?.aborted) return Promise.resolve(null);
    return new Promise(resolve => {
      const question: PendingQuestion = {
        title, options: [...options], multiple: multiple && options.length > 1, chosen: new Set(), index: 0, text: "", cursor: 0, offset: 0,
        finish: answer => {
          signal?.removeEventListener("abort", abort);
          const index = this.pending.indexOf(question);
          if (index < 0) return;
          this.pending.splice(index, 1);
          if (index < this.current) this.current--;
          this.current = Math.min(this.current, Math.max(0, this.pending.length - 1));
          if (!this.pending.length) this.focused = false;
          resolve(answer);
          this.changed();
        },
      };
      const abort = (): void => question.finish(null);
      this.pending.push(question);
      this.focused = true;
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      else this.changed();
    });
  }

  open(): void { if (this.count) { this.focused = true; this.changed(); } }
  hide(): void { this.focused = false; this.changed(); }
  clear(): void { for (const question of [...this.pending]) question.finish(null); }

  select(position: number): void {
    if (!this.count) return;
    this.current = Math.max(0, Math.min(this.count - 1, position));
    this.changed();
  }

  private openQuestion(): PendingQuestion | undefined { return this.pending[this.current]; }

  private answer(question: PendingQuestion, value: string): void {
    question.finish(value);
    if (value === QUESTION_CHAT) this.focused = false;
    this.changed();
  }

  private toggle(question: PendingQuestion, index: number): void {
    question.chosen = question.chosen.has(index) ? new Set([...question.chosen].filter(value => value !== index)) : new Set([...question.chosen, index]);
  }

  private reply(question: PendingQuestion): string {
    const typed = question.text.trim();
    if (!question.multiple || !question.chosen.size) return question.options[question.index] ?? typed;
    return joinAnswers([...question.options.filter((_, index) => question.chosen.has(index)), ...(typed ? [typed] : [])]);
  }

  paste(text: string): void {
    const q = this.openQuestion();
    if (!q || !this.focused) return;
    const clean = plainText(text).replace(/[\r\n\t]+/g, " ");
    q.index = q.options.length;
    q.text = q.text.slice(0, q.cursor) + clean + q.text.slice(q.cursor);
    q.cursor += clean.length;
    q.offset = -1;
    this.changed();
  }

  key(text: string, key: ScreenKey): void {
    const q = this.openQuestion();
    if (!q || !this.focused) return;
    const other = q.options.length;
    if (key.name === "escape" || key.meta && key.name === "down") { this.hide(); return; }
    if (key.name === "delete" || text === "\x1d" || key.ctrl && key.name === "]") { this.answer(q, QUESTION_SKIPPED); return; }
    if (key.name === "return" || key.name === "enter") {
      if (q.index === other + 1) { this.answer(q, QUESTION_SKIPPED); return; }
      if (q.index === other + 2) { this.answer(q, QUESTION_CHAT); return; }
      const answer = this.reply(q);
      if (answer) this.answer(q, answer);
      return;
    }
    if (q.multiple && text === " " && q.index < other) { this.toggle(q, q.index); this.changed(); return; }
    const editing = q.index === other && q.text.length > 0;
    if ((key.name === "left" || key.name === "right") && !editing && !key.shift) {
      this.select(this.current + (key.name === "left" ? -1 : 1));
      return;
    }
    if (key.name === "pageup" || key.name === "pagedown") {
      q.offset = Math.max(0, q.offset + (key.name === "pageup" ? -3 : 3));
    } else if (key.name === "up" || key.name === "down" || key.name === "tab") {
      const delta = key.name === "up" || key.shift ? -1 : 1;
      const total = other + FIXED_CHOICES;
      q.index = (q.index + delta + total) % total;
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
    const question = this.openQuestion();
    if (index === undefined || !question) return;
    question.index = index;
    if (question.multiple && index < question.options.length) this.toggle(question, index);
    question.offset = -1;
    this.changed();
  }

  render(columns: number, maxRows: number, style: QueueStyle = PLAIN_QUEUE_STYLE) {
    this.hitRows.clear();
    const width = Math.max(8, columns - 1);
    if (!this.count) return { lines: [] as string[], cursorRow: 0, cursorCol: 1 };
    const countLabel = this.count === 1 ? tr("1 domanda", "1 question") : tr("{count} domande", "{count} questions", { count: this.count });
    if (!this.focused) return {
      lines: [fitLine(style.heading("  ? " + countLabel) + style.muted("  ·  " + tr("Alt+↑ per rispondere", "Alt+↑ to answer")), width)],
      cursorRow: 0, cursorCol: 1,
    };
    const q = this.openQuestion()!;
    const card = width - 1;
    const inner = Math.max(2, card - 4);
    const textStyle = style.text ?? style.selected;
    const fill = (row: string): string => {
      const content = fitLine(row, inner);
      return content + " ".repeat(Math.max(0, inner - terminalWidth(content)));
    };
    const panel = (row: string): string => {
      if (style.panel) return style.panel(row);
      return "\x1b[48;5;236m" + row.replace(/\x1b\[0m/g, "\x1b[0m\x1b[48;5;236m") + "\x1b[0m";
    };
    const framed = (row: string): string => " " + style.muted("│") + panel(" " + fill(row) + " ") + style.muted("│");

    const title = "? " + tr("Talos chiede", "Talos asks");
    const counter = this.count > 1
      ? ` ${this.pending.map((_, index) => index === this.current ? "●" : "○").join(" ")}  ${tr("Domanda {current} di {count}", "Question {current} of {count}", { current: this.current + 1, count: this.count })} `
      : "";
    const room = card - 4 - terminalWidth(title) - 1;
    const shownCounter = terminalWidth(counter) + 1 <= room ? counter : "";
    const shownTitle = fitLine(title, Math.max(1, card - 5));
    const dashes = Math.max(0, card - 4 - terminalWidth(shownTitle) - 1 - terminalWidth(shownCounter) - (shownCounter ? 1 : 0));
    const top = " " + style.muted("╭─ ") + style.heading(shownTitle) + style.muted(" " + "─".repeat(dashes))
      + (shownCounter ? style.muted(shownCounter + "─") : "") + style.muted("╮");

    const body: string[] = [];
    body.push(...wrapText(plainText(q.title), inner, true).map(row => style.heading(row)));
    body.push("");
    const ranges: { start: number; end: number; index: number }[] = [];
    let selectedRow = 0, selectedEnd = 0, cursorCol = 4;
    const fixed = [tr("Altro", "Other"), tr("Salta", "Skip"), tr("Parlane in chat", "Chat about this")];
    [...q.options, ...fixed].forEach((option, index) => {
      if (index === q.options.length && q.options.length) body.push(style.muted("┄".repeat(inner)));
      const start = body.length;
      const selected = index === q.index;
      const mark = q.multiple && index < q.options.length ? q.chosen.has(index) ? "[x] " : "[ ] " : "";
      const prefix = `${selected ? "›" : " "} ${index + 1}. ${mark}`;
      const available = Math.max(1, inner - terminalWidth(prefix));
      if (selected) selectedRow = body.length;
      if (index === q.options.length && selected) {
        let from = 0;
        while (from < q.cursor && terminalWidth(q.text.slice(from, q.cursor)) >= available) from++;
        cursorCol = 3 + terminalWidth(prefix) + terminalWidth(q.text.slice(from, q.cursor));
        body.push(style.heading(prefix) + (q.text ? textStyle(fitLine(q.text.slice(from), available)) : style.muted(fitLine(option, available))));
      } else {
        for (const [part, row] of wrapText(plainText(option), available, true).entries()) {
          const line = (part ? " ".repeat(prefix.length) : prefix) + row;
          body.push(selected ? style.selected(padLine(line, inner)) : index < q.options.length ? textStyle(line) : style.muted(line));
        }
      }
      ranges.push({ start, end: body.length, index });
      if (selected) selectedEnd = body.length;
    });

    const shortcuts = (q.multiple ? tr("Click / Spazio segna · ↑↓ scorri · Invio invia le scelte · Canc salta · Alt+↓ prompt", "Click / Space tick · ↑↓ move · Enter submit choices · Del skip · Alt+↓ main prompt") : tr("Click / ↑↓ scegli · Invio invia · Canc salta · Alt+↓ prompt", "Click / ↑↓ select · Enter submit · Del skip · Alt+↓ main prompt"))
      + (this.count > 1 ? " · " + tr("←→ altre domande", "←→ other questions") : "");
    const footer = wrapText(shortcuts, Math.max(2, width - 3), true).map(row => fitLine(style.muted("   " + row), width))
      .slice(0, Math.max(0, maxRows - 3));
    const page = Math.max(1, maxRows - footer.length - 2);
    if (q.offset < 0) q.offset = Math.max(0, Math.min(selectedRow, selectedEnd - page));
    q.offset = Math.min(q.offset, Math.max(0, body.length - page));
    for (const range of ranges) {
      for (let row = Math.max(range.start, q.offset); row < Math.min(range.end, q.offset + page); row++) {
        this.hitRows.set(row - q.offset + 1, range.index);
      }
    }
    const above = q.offset > 0, below = q.offset + page < body.length;
    const marker = above && below ? " ↕ " : above ? " ↑ " : below ? " ↓ " : "";
    const bottomDashes = Math.max(0, card - 2 - terminalWidth(marker) - (marker ? 2 : 0));
    const bottom = " " + style.muted("╰" + "─".repeat(bottomDashes) + (marker ? marker + "──" : "") + "╯");
    const lines = [top, ...body.slice(q.offset, q.offset + page).map(framed), bottom, ...footer];
    return { lines, cursorRow: Math.max(1, Math.min(selectedRow - q.offset + 1, lines.length - footer.length - 2)),
      cursorCol: Math.min(width, cursorCol + 1) };
  }
}
