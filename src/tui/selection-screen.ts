import { orderedPoints, rangeText, rowCells, type TextPoint } from "./selection-text.js";
import type { ScreenKey, ScreenPointer, TerminalScreen } from "./terminal-screen.js";
import { fitLine, plainText, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";

const HEADER_ROWS = 1;

export class SelectionScreen implements TerminalScreen {
  private cursor: TextPoint;
  private anchor?: TextPoint;
  private pressed?: TextPoint;
  private page = 1;

  constructor(private readonly rows: readonly string[], private top: number, private readonly options: {
    readonly copy: (text: string) => void; readonly muted?: (text: string) => string; readonly start?: number }) {
    this.cursor = { row: this.clampRow(options.start ?? rows.length - 1), cell: 0 };
  }

  private clampRow(row: number): number { return Math.max(0, Math.min(this.rows.length - 1, row)); }
  private width(row: number): number { return Math.max(0, terminalWidth(plainText(this.rows[row] ?? "").trimEnd()) - 1); }

  private move(row: number, cell: number): void {
    const next = this.clampRow(row);
    this.cursor = { row: next, cell: Math.max(0, Math.min(this.width(next), cell)) };
    this.reveal();
  }

  private reveal(): void {
    if (this.cursor.row < this.top) this.top = this.cursor.row;
    if (this.cursor.row >= this.top + this.page) this.top = this.cursor.row - this.page + 1;
  }

  key(text: string, key: ScreenKey): "close" | void {
    if (key.name === "escape") { if (!this.anchor) return "close"; this.anchor = undefined; return; }
    if (text === "q" || key.ctrl && key.name === "c") return "close";
    if (key.name === "return" || key.name === "enter" || text === "c") {
      const copied = rangeText(this.rows, this.anchor ?? { row: this.cursor.row, cell: 0 }, this.anchor ? this.cursor : { row: this.cursor.row, cell: Infinity });
      if (copied.trim()) this.options.copy(copied);
      return "close";
    }
    if (text === " " || text === "v") { this.anchor = this.anchor ? undefined : this.cursor; return; }
    if (text === "a") { this.anchor = { row: 0, cell: 0 }; this.move(this.rows.length - 1, Infinity); return; }
    const { row, cell } = this.cursor;
    const targets: Readonly<Record<string, readonly [number, number]>> = {
      up: [row - 1, cell], down: [row + 1, cell], pageup: [row - this.page, cell], pagedown: [row + this.page, cell],
      left: cell > 0 || row === 0 ? [row, cell - 1] : [row - 1, Infinity], right: cell < this.width(row) || row === this.rows.length - 1 ? [row, cell + 1] : [row + 1, 0],
      home: key.ctrl ? [0, 0] : [row, 0], end: key.ctrl ? [this.rows.length - 1, Infinity] : [row, Infinity],
    };
    const target = targets[key.name ?? ""];
    if (!target) return;
    if (key.shift) this.anchor ??= this.cursor;
    this.move(target[0], target[1]);
  }

  scroll(delta: number): void {
    this.top = Math.max(0, Math.min(Math.max(0, this.rows.length - this.page), this.top + delta));
    this.cursor = { ...this.cursor, row: Math.max(this.top, Math.min(this.top + this.page - 1, this.cursor.row)) };
  }

  pointerEvent(x: number, y: number, event: ScreenPointer): boolean {
    if (event.button !== "left") return false;
    if (event.type === "up") { this.pressed = undefined; return false; }
    const row = this.top + y - 1 - HEADER_ROWS;
    if (event.type === "down") {
      if (y <= HEADER_ROWS || y > HEADER_ROWS + this.page) return false;
      if (event.shift) this.anchor ??= this.cursor; else this.anchor = undefined;
      this.move(row, x - 1);
      this.pressed = this.anchor ?? this.cursor;
      return true;
    }
    if (!this.pressed) return false;
    this.anchor = this.pressed;
    this.move(row, x - 1);
    return true;
  }

  private paint(index: number): string {
    const line = this.rows[index]!, range = this.anchor ? orderedPoints(this.anchor, this.cursor) : undefined;
    const selected = range && index >= range[0].row && index <= range[1].row;
    if (selected) {
      const part = rowCells(line, index === range[0].row ? range[0].cell : 0, index === range[1].row ? range[1].cell : Infinity);
      return part.before + "\x1b[7m" + (part.inside || " ") + "\x1b[27m" + part.after;
    }
    if (index !== this.cursor.row) return line;
    const part = rowCells(line, this.cursor.cell, this.cursor.cell);
    return part.before + "\x1b[7m" + (part.inside || " ") + "\x1b[27m" + part.after;
  }

  render(width: number, height: number): readonly string[] {
    const muted = this.options.muted ?? ((text: string) => text);
    this.page = Math.max(1, height - HEADER_ROWS - 1);
    this.top = Math.max(0, Math.min(this.top, Math.max(0, this.rows.length - this.page)));
    this.reveal();
    const title = tr("Selezione del testo · riga {row} di {total}", "Text selection · row {row} of {total}", { row: this.cursor.row + 1, total: this.rows.length });
    return [
      fitLine(" " + muted(title), Math.max(1, width - 1)),
      ...Array.from({ length: this.page }, (_, index) => this.top + index < this.rows.length ? fitLine(this.paint(this.top + index), Math.max(1, width - 1), false) : ""),
      fitLine(" " + muted(tr("Shift+frecce o Spazio selezionano · PgUp/PgDn scorrono · A tutto · Invio copia · Esc esce", "Shift+arrows or Space select · PgUp/PgDn scroll · A all · Enter copies · Esc exits")), Math.max(1, width - 1)),
    ].slice(0, height);
  }
}
