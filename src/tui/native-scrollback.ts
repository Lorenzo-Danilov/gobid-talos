import { fitLine, padLine } from "./terminal-text.js";
import { ScrollbackArchive } from "./scrollback-archive.js";

export interface ScrollbackLine {
  readonly id: number;
  readonly text: string;
  readonly through?: number;
  readonly at?: number;
  readonly chapter?: number;
  readonly railed?: number;
  readonly running?: boolean;
}
export interface ScrollbackInput {
  readonly lines: readonly string[];
  readonly cursorRow: number;
  readonly cursorCol: number;
}

const RESET = "\x1b[0m\x1b]8;;\x1b\\";
const SYNC_ON = "\x1b[?2026h";
const SYNC_OFF = "\x1b[?2026l";
const move = (from: number, to: number): string => from === to ? "\r"
  : `\r\x1b[${Math.abs(from - to)}${to < from ? "A" : "B"}`;

export class NativeScrollback {
  private committedThrough = 0;
  private readonly history = new ScrollbackArchive();
  private frame: readonly string[] = [];
  private tail: readonly ScrollbackLine[] = [];
  private cursorRow = 0;
  private cursorCol = 1;
  private width = 0;
  private height = 0;
  private invalidated = false;
  private preamble: readonly string[] = [];

  private omittedRanges: {start: number; end: number}[] = [];
  omitRange(start: number, end: number): void {
    this.omittedRanges.push({start, end});
    this.invalidated = true;
  }
  private omitted(id: number): boolean { return this.omittedRanges.some(range => id >= range.start && id <= range.end); }

  isCommitted(id: number): boolean { return id <= this.committedThrough; }

  invalidate(): void { this.invalidated = true; }

  reset(): string {
    this.committedThrough = 0;
    this.omittedRanges = [];
    this.history.clear();
    this.frame = [];
    this.tail = [];
    this.cursorRow = 0;
    this.cursorCol = 1;
    this.width = 0;
    this.height = 0;
    this.invalidated = false;
    this.preamble = [];
    return SYNC_ON + RESET + "\x1b[2J\x1b[3J\x1b[H" + SYNC_OFF;
  }

  render(log: readonly ScrollbackLine[], input: ScrollbackInput, width: number, height: number, hideCursor = false, preamble: readonly string[] = [], emit?: (chunk: string) => void, surface?: (line: string) => string): string {
    if (width < 1 || height < 1) return "";
    const columns = Math.max(1, width);
    const rows = Math.max(1, height);
    const textWidth = Math.max(1, columns - 1);
    const paintLine = (line: string) => surface ? surface(padLine(line, textWidth)) : fitLine(line, textWidth);
    const preambleChanged = preamble.length !== this.preamble.length || preamble.some((line, i) => line !== this.preamble[i]);
    const resized = this.width !== 0 && (this.invalidated || this.width !== columns || this.height !== rows || preambleChanged);
    if (resized) { this.frame = []; this.cursorRow = 0; this.cursorCol = 1; }
    const capacity = Math.max(1, rows - 2);
    const offset = Math.max(0, Math.min(input.cursorRow, input.lines.length - capacity));
    const live = input.lines.slice(offset, offset + capacity).map(paintLine);
    let low = 0;
    let high = log.length;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      if (this.isCommitted(log[middle]!.id)) low = middle + 1;
      else high = middle;
    }
    const pending = log.slice(low);
    const keep = Math.max(0, Math.min(8, rows - live.length - 1));
    const split = Math.max(0, pending.length - keep);
    const committed = pending.slice(0, split);
    const tail = pending.slice(split);
    const frame = [...tail.map(line => paintLine(line.text)), ...live];
    const row = tail.length + Math.max(0, Math.min(input.cursorRow - offset, live.length - 1));
    const col = Math.max(1, Math.min(input.cursorCol, textWidth));
    let start = 0;
    if (!committed.length && !resized) {
      while (start < frame.length && start < this.frame.length && frame[start] === this.frame[start]) start++;
      if (frame.length > this.frame.length) start = Math.min(start, Math.max(0, this.frame.length - 1));
    }
    const changed = committed.length > 0 || resized || start < Math.max(frame.length, this.frame.length);
    if (!changed && row === this.cursorRow && col === this.cursorCol) return "";
    let out = SYNC_ON;
    const append = (text: string): void => {
      out += text;
      if (emit && out.length >= 64 * 1024) { emit(out); out = ""; }
    };
    if (resized) out += RESET + "\x1b[2J\x1b[3J\x1b[H";
    if (resized || this.width === 0) {
      for (const line of preamble) out += paintLine(line) + RESET + "\r\n";
      for (const line of this.history) if (!this.omitted(line.id)) append(paintLine(line.text) + RESET + "\r\n");
    }
    let current = this.cursorRow;
    if (changed && !resized && !committed.length && frame.length === this.frame.length) {
      out += "\x1b[?25l";
      for (let i = start; i < frame.length; i++) {
        if (frame[i] === this.frame[i]) continue;
        out += move(current, i) + "\x1b[2K" + frame[i] + RESET;
        current = i;
      }
    } else if (changed) {
      out += move(current, start) + "\x1b[J";
      for (const line of committed) append(paintLine(line.text) + RESET + "\r\n");
      out += frame.slice(start).map(line => line + RESET).join("\r\n");
      current = Math.max(start, frame.length - 1);
    }
    out += move(current, row) + `\x1b[${col}G` + (hideCursor ? "\x1b[?25l" : "\x1b[?25h") + SYNC_OFF;
    if (committed.length) this.committedThrough = Math.max(this.committedThrough, committed.at(-1)!.through ?? committed.at(-1)!.id);
    for (const line of committed) this.history.push(line);
    this.frame = frame;
    this.tail = tail;
    this.cursorRow = row;
    this.cursorCol = col;
    this.width = columns;
    this.height = rows;
    this.invalidated = false;
    this.preamble = preamble.slice();
    return out;
  }

  release(): string {
    if (!this.frame.length) return "";
    const out = SYNC_ON + move(this.cursorRow, 0) + "\x1b[J"
      + this.tail.map(line => fitLine(line.text, Math.max(1, this.width - 1)) + RESET + "\r\n").join("")
      + "\x1b[?25h" + SYNC_OFF;
    if (this.tail.length) this.committedThrough = Math.max(this.committedThrough, this.tail.at(-1)!.through ?? this.tail.at(-1)!.id);
    for (const line of this.tail) this.history.push(line);
    this.frame = [];
    this.tail = [];
    this.cursorRow = 0;
    this.cursorCol = 1;
    return out;
  }

  dispose(): void { this.history.clear(); }

}
