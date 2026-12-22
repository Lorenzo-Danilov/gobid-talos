import { plainText, terminalWidth } from "./terminal-text.js";

interface Point { readonly x: number; readonly y: number }
const words = new Intl.Segmenter(undefined, { granularity: "word" });
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export class TextSelection {
  private anchor?: Point;
  private end?: Point;
  private snapshot: readonly string[] = [];
  private selecting = false;
  private word = false;
  private columns = Infinity;
  get active(): boolean { return !!this.anchor; }
  get dragging(): boolean { return this.active && this.selecting; }
  get wordSelected(): boolean { return this.word; }
  begin(x: number, y: number, lines: readonly string[], columns = Infinity): void {
    this.columns = Math.max(1, columns);
    x = Math.min(x, this.columns);
    this.anchor = this.end = { x, y };
    this.selecting = true; this.word = false;
    this.snapshot = [...lines];
  }
  move(x: number, y: number): void {
    this.word = false;
    if (this.anchor) this.end = { x: Math.max(1, Math.min(this.columns, x)), y: Math.max(1, Math.min(this.snapshot.length, y)) };
  }
  selectWord(x: number, y: number, lines: readonly string[], columns = Infinity): boolean {
    if (x > columns) return false;
    const line = plainText(lines[y - 1] ?? "");
    let cell = 0, character = -1;
    for (const part of graphemes.segment(line)) {
      const width = terminalWidth(part.segment);
      if (x - 1 >= cell && x - 1 < cell + width) { character = part.index; break; }
      cell += width;
    }
    if (character < 0) return false;
    const word = [...words.segment(line)].find(part => character >= part.index && character < part.index + part.segment.length);
    if (!word?.segment.trim()) return false;
    const start = terminalWidth(line.slice(0, word.index));
    const end = start + terminalWidth(word.segment);
    this.begin(start + 1, y, lines, columns);
    this.end = { x: end, y }; this.word = true;
    return true;
  }
  finish(): void { this.selecting = false; }
  matches(lines: readonly string[]): boolean {
    return this.snapshot.every((line, index) => !this.range(index + 1)
      || plainText(line) === plainText(lines[index] ?? ""));
  }
  clear(): void { this.anchor = this.end = undefined; this.snapshot = []; this.selecting = false; this.word = false; this.columns = Infinity; }
  private range(row: number): readonly [number, number] | null {
    if (!this.anchor || !this.end || !this.word && this.anchor.x === this.end.x && this.anchor.y === this.end.y) return null;
    const ordered = this.anchor.y < this.end.y || this.anchor.y === this.end.y && this.anchor.x <= this.end.x;
    const start = ordered ? this.anchor : this.end, end = ordered ? this.end : this.anchor;
    if (row < start.y || row > end.y) return null;
    return [row === start.y ? start.x - 1 : 0, Math.min(this.columns, row === end.y ? end.x : Infinity)];
  }
  private pieces(line: string, range: readonly [number, number]) {
    let cell = 0;
    return [...graphemes.segment(plainText(line))].map(({ segment }) => {
      const start = cell;
      cell += terminalWidth(segment);
      return { text: segment, selected: cell > range[0] && start < range[1] };
    });
  }
  text(): string {
    const rows = this.snapshot.flatMap((line, i) => {
      const range = this.range(i + 1);
      return range ? [{ whole: range[0] === 0, text: this.pieces(line, range).filter(piece => piece.selected).map(piece => piece.text).join("").trimEnd() }] : [];
    });
    const margin = rows.every(row => !row.whole || !row.text || row.text.startsWith(" "));
    return rows.map(row => margin && row.whole ? row.text.slice(1) : row.text).join("\n");
  }
  render(lines: readonly string[] = this.snapshot): readonly string[] {
    return lines.map((line, i) => {
      const range = this.range(i + 1);
      if (!range) return line;
      return this.pieces(line, range).map(piece => piece.selected ? `\x1b[7m${piece.text}\x1b[27m` : piece.text).join("");
    });
  }
}
