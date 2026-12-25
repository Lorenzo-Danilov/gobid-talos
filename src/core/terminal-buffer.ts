const MAX_HISTORY = 1000;
const WIDE = /[\u{1100}-\u{115f}\u{2e80}-\u{303e}\u{3041}-\u{a4cf}\u{ac00}-\u{d7a3}\u{f900}-\u{faff}\u{fe30}-\u{fe6f}\u{ff00}-\u{ff60}\u{ffe0}-\u{ffe6}\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f900}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const COMBINING = /[\p{Mn}\p{Me}\p{Cf}]/u;
const LINE_DRAWING: Readonly<Record<string, string>> = { j: "┘", k: "┐", l: "┌", m: "└", n: "┼", q: "─", t: "├", u: "┤", v: "┴", w: "┬", x: "│", a: "▒", "`": "◆", "~": "·" };
const CSI = /\x1b\[([0-?]*)([ -/]*)([@-~])/y;
const CSI_OPEN = /\x1b\[[0-?]*[ -/]*$/y;

interface Row { cells: string[]; wrapped: boolean }
interface Cursor { x: number; y: number }

const emptyRow = (columns: number): Row => ({ cells: Array.from({ length: columns }, () => " "), wrapped: false });
const emptyRows = (count: number, columns: number): Row[] => Array.from({ length: count }, () => emptyRow(columns));
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

function logicalLines(rows: readonly Row[]): string[] {
  const lines: string[] = [];
  let open = "";
  for (const row of rows) {
    open += row.cells.join("");
    if (row.wrapped) continue;
    lines.push(open.trimEnd());
    open = "";
  }
  if (open) lines.push(open.trimEnd());
  return lines;
}

export class TerminalBuffer {
  private screen: Row[];
  private main: Row[] | undefined;
  private history: Row[] = [];
  private cursor: Cursor = { x: 0, y: 0 };
  private saved: Cursor = { x: 0, y: 0 };
  private mainCursor: Cursor = { x: 0, y: 0 };
  private wrapPending = false;
  private autowrap = true;
  private originMode = false;
  private top = 0;
  private bottom: number;
  private carry = "";
  private skipping = false;
  private lastPrinted = " ";
  private charsets = [false, false];
  private charset = 0;
  applicationCursor = false;

  constructor(private width: number, private height: number) {
    this.screen = emptyRows(height, width);
    this.bottom = height - 1;
  }

  get columns(): number { return this.width; }
  get rows(): number { return this.height; }
  get alternate(): boolean { return this.main !== undefined; }
  get position(): { readonly row: number; readonly column: number } { return { row: this.cursor.y + 1, column: this.cursor.x + 1 }; }

  lines(): string[] {
    const lines = logicalLines(this.screen);
    while (lines.length && !lines.at(-1)) lines.pop();
    return lines;
  }

  pastLines(limit: number): string[] {
    return logicalLines(this.history).slice(-limit);
  }

  cursorLine(typed = ""): string {
    let first = this.cursor.y, last = this.cursor.y;
    while (first > 0 && this.screen[first - 1]!.wrapped) first--;
    while (last < this.height - 1 && this.screen[last]!.wrapped) last++;
    const text = (from: number, to: number): string => this.screen.slice(from, to).map(row => row.cells.join("")).join("");
    const cells = this.screen[this.cursor.y]!.cells, at = this.cursor.x + (this.wrapPending ? 1 : 0);
    return text(first, this.cursor.y) + cells.slice(0, at).join("") + typed + (cells.slice(at).join("") + text(this.cursor.y + 1, last + 1)).trimEnd();
  }

  repaint(): string {
    const { row, column } = this.position;
    if (this.alternate) return "\x1b[?1049h\x1b[2J" + this.screen.map((line, index) => `\x1b[${index + 1};1H${line.cells.join("").trimEnd()}`).join("") + `\x1b[${row};${column}H`;
    const used = this.screen.slice(0, this.cursor.y + 1).map(line => line.cells.join("").trimEnd());
    const last = this.screen[this.cursor.y]!.cells.slice(0, this.cursor.x).join("");
    return [...used.slice(0, -1), last].join("\r\n");
  }

  blank(): void {
    this.history = [];
    this.screen = emptyRows(this.height, this.width);
    if (this.main) this.main = emptyRows(this.height, this.width);
  }

  resize(columns: number, rows: number): void {
    const fit = (source: Row[], cursor: Cursor): Row[] => {
      const extra = clamp(cursor.y - rows + 1, 0, Math.max(0, source.length - rows));
      const kept = source.slice(extra, extra + rows).map(row => ({
        cells: row.cells.length > columns ? row.cells.slice(0, columns) : [...row.cells, ...Array.from({ length: columns - row.cells.length }, () => " ")],
        wrapped: row.wrapped && row.cells.length === columns,
      }));
      if (source === this.screen && !this.main) this.remember(source.slice(0, extra));
      cursor.y = clamp(cursor.y - extra, 0, rows - 1);
      cursor.x = clamp(cursor.x, 0, columns - 1);
      return [...kept, ...emptyRows(rows - kept.length, columns)];
    };
    const screen = fit(this.screen, this.cursor);
    if (this.main) this.main = fit(this.main, this.mainCursor);
    this.screen = screen;
    this.width = columns; this.height = rows;
    this.top = 0; this.bottom = rows - 1; this.wrapPending = false;
  }

  feed(chunk: string): string {
    const text = this.carry + chunk;
    this.carry = "";
    let replies = "", at = 0;
    while (at < text.length) {
      if (this.skipping) {
        const end = /\x07|\x1b\\|\x18|\x1a/g;
        end.lastIndex = at;
        const found = end.exec(text);
        if (!found) { if (text.endsWith("\x1b")) this.carry = "\x1b"; return replies; }
        this.skipping = false; at = end.lastIndex;
        continue;
      }
      const code = text.charCodeAt(at);
      if (code === 0x1b) {
        CSI.lastIndex = at;
        const csi = CSI.exec(text);
        if (csi) { at = CSI.lastIndex; replies += this.control(csi[1]!, csi[2]!, csi[3]!); continue; }
        CSI_OPEN.lastIndex = at;
        const next = text[at + 1];
        if (next === undefined || CSI_OPEN.test(text) || /[()*+#%]/.test(next) && text[at + 2] === undefined) {
          if (text.length - at < 256) this.carry = text.slice(at);
          return replies;
        }
        if (/[\]PX^_]/.test(next)) { this.skipping = true; at += 2; continue; }
        if (/[()]/.test(next)) this.charsets[next === "(" ? 0 : 1] = text[at + 2] === "0";
        if (/[()*+#%]/.test(next)) { at += 3; continue; }
        this.escape(next);
        at += 2;
        continue;
      }
      if (code < 0x20 || code === 0x7f) { this.c0(code); at++; continue; }
      const char = String.fromCodePoint(text.codePointAt(at)!);
      if (char.length === 1 && code >= 0xd800 && code <= 0xdbff && at === text.length - 1) { this.carry = char; return replies; }
      this.print(char);
      at += char.length;
    }
    return replies;
  }

  private remember(rows: readonly Row[]): void {
    for (const row of rows) this.history.push(row);
    if (this.history.length > MAX_HISTORY * 2) this.history = this.history.slice(-MAX_HISTORY);
  }

  private c0(code: number): void {
    if (code === 8) { this.cursor.x = Math.max(0, this.cursor.x - 1); this.wrapPending = false; }
    else if (code === 9) { this.cursor.x = Math.min(this.width - 1, (Math.floor(this.cursor.x / 8) + 1) * 8); this.wrapPending = false; }
    else if (code >= 10 && code <= 12) this.lineFeed();
    else if (code === 13) { this.cursor.x = 0; this.wrapPending = false; }
    else if (code === 14) this.charset = 1;
    else if (code === 15) this.charset = 0;
  }

  private lineFeed(): void {
    this.wrapPending = false;
    if (this.cursor.y === this.bottom) this.scrollUp(1);
    else if (this.cursor.y < this.height - 1) this.cursor.y++;
  }

  private scrollUp(count: number, from = this.top): void {
    const amount = clamp(count, 0, this.bottom - from + 1);
    const removed = this.screen.splice(from, amount);
    if (from === 0 && !this.main) this.remember(removed);
    this.screen.splice(this.bottom - amount + 1, 0, ...emptyRows(amount, this.width));
  }

  private scrollDown(count: number, from = this.top): void {
    const amount = clamp(count, 0, this.bottom - from + 1);
    this.screen.splice(this.bottom - amount + 1, amount);
    this.screen.splice(from, 0, ...emptyRows(amount, this.width));
  }

  private print(raw: string): void {
    const char = this.charsets[this.charset] ? LINE_DRAWING[raw] ?? raw : raw;
    if (COMBINING.test(char)) {
      const cells = this.screen[this.cursor.y]!.cells, at = this.wrapPending ? this.cursor.x : this.cursor.x - 1;
      const target = cells[at] === "" ? at - 1 : at;
      if (target >= 0 && cells[target]!.length < 16) cells[target] += char;
      return;
    }
    const size = WIDE.test(char) && this.width > 1 ? 2 : 1;
    if (this.autowrap && (this.wrapPending || this.cursor.x + size > this.width)) {
      this.screen[this.cursor.y]!.wrapped = true;
      this.cursor.x = 0;
      this.lineFeed();
    }
    this.wrapPending = false;
    const x = Math.min(this.cursor.x, this.width - size), cells = this.screen[this.cursor.y]!.cells;
    if (cells[x] === "" && x > 0) cells[x - 1] = " ";
    if (cells[x + size] === "") cells[x + size] = " ";
    cells[x] = char;
    if (size === 2) cells[x + 1] = "";
    this.lastPrinted = raw;
    if (x + size >= this.width) { this.cursor.x = this.width - 1; this.wrapPending = this.autowrap; }
    else this.cursor.x = x + size;
  }

  private escape(command: string): void {
    if (command === "7") this.saved = { ...this.cursor };
    else if (command === "8") this.moveTo(this.saved.x, this.saved.y);
    else if (command === "D") this.lineFeed();
    else if (command === "E") { this.cursor.x = 0; this.lineFeed(); }
    else if (command === "M") { if (this.cursor.y === this.top) this.scrollDown(1); else this.moveTo(this.cursor.x, this.cursor.y - 1); }
    else if (command === "c") {
      this.main = undefined; this.charsets = [false, false]; this.charset = 0; this.autowrap = true; this.originMode = false; this.applicationCursor = false;
      this.top = 0; this.bottom = this.height - 1; this.screen = emptyRows(this.height, this.width); this.moveTo(0, 0);
    }
  }

  private moveTo(x: number, y: number): void {
    this.cursor = { x: clamp(x, 0, this.width - 1), y: clamp(y, 0, this.height - 1) };
    this.wrapPending = false;
  }

  private erase(y: number, from: number, to: number): void {
    const row = this.screen[y];
    if (!row) return;
    for (let x = Math.max(0, from); x < Math.min(to, this.width); x++) row.cells[x] = " ";
    if (to >= this.width) row.wrapped = false;
  }

  private alternateScreen(on: boolean): void {
    if (on === this.alternate) return;
    if (on) { this.main = this.screen; this.mainCursor = { ...this.cursor }; this.screen = emptyRows(this.height, this.width); }
    else { this.screen = this.main!; this.main = undefined; this.moveTo(this.mainCursor.x, this.mainCursor.y); }
    this.top = 0; this.bottom = this.height - 1;
  }

  private modes(params: string, on: boolean): void {
    if (!params.startsWith("?")) return;
    for (const mode of params.slice(1).split(";")) {
      if (mode === "1049" || mode === "1047" || mode === "47") this.alternateScreen(on);
      else if (mode === "7") this.autowrap = on;
      else if (mode === "1") this.applicationCursor = on;
      else if (mode === "6") { this.originMode = on; this.moveTo(0, on ? this.top : 0); }
    }
  }

  private control(params: string, middle: string, final: string): string {
    if (final === "h" || final === "l") { this.modes(params, final === "h"); return ""; }
    if (middle || /^[<=>?]/.test(params) && !/^\?[0-3]?$/.test(params)) return "";
    const numbers = params.replace("?", "").split(";").map(part => Number.parseInt(part, 10) || 0);
    const first = numbers[0] ?? 0, count = Math.min(Math.max(1, first), 10_000), { x, y } = this.cursor, cells = this.screen[y]!.cells;
    const originTop = this.originMode ? this.top : 0;
    switch (final) {
      case "A": this.moveTo(x, Math.max(y >= this.top ? this.top : 0, y - count)); break;
      case "B": case "e": this.moveTo(x, Math.min(y <= this.bottom ? this.bottom : this.height - 1, y + count)); break;
      case "C": case "a": this.moveTo(x + count, y); break;
      case "D": this.moveTo(x - count, y); break;
      case "E": this.moveTo(0, y + count); break;
      case "F": this.moveTo(0, y - count); break;
      case "G": case "`": this.moveTo(count - 1, y); break;
      case "d": this.moveTo(x, originTop + count - 1); break;
      case "H": case "f": this.moveTo(Math.max(1, numbers[1] ?? 1) - 1, originTop + count - 1); break;
      case "I": this.moveTo((Math.floor(x / 8) + count) * 8, y); break;
      case "Z": this.moveTo((Math.ceil(x / 8) - count) * 8, y); break;
      case "J":
        if (first === 0) { this.erase(y, x, this.width); for (let row = y + 1; row < this.height; row++) this.erase(row, 0, this.width); }
        else if (first === 1) { for (let row = 0; row < y; row++) this.erase(row, 0, this.width); this.erase(y, 0, x + 1); }
        else if (first === 2) for (let row = 0; row < this.height; row++) this.erase(row, 0, this.width);
        else if (first === 3) this.history = [];
        break;
      case "K": this.erase(y, first === 0 ? x : 0, first === 1 ? x + 1 : this.width); break;
      case "X": this.erase(y, x, x + count); break;
      case "P": this.screen[y] = { wrapped: false, cells: [...cells.slice(0, x), ...cells.slice(x + count), ...Array.from({ length: Math.min(count, this.width - x) }, () => " ")] }; break;
      case "@": this.screen[y] = { wrapped: false, cells: [...cells.slice(0, x), ...Array.from({ length: Math.min(count, this.width - x) }, () => " "), ...cells.slice(x)].slice(0, this.width) }; break;
      case "L": if (y >= this.top && y <= this.bottom) this.scrollDown(count, y); break;
      case "M": if (y >= this.top && y <= this.bottom) this.dropLines(count, y); break;
      case "S": this.scrollUp(count); break;
      case "T": this.scrollDown(count); break;
      case "b": for (let index = 0; index < Math.min(count, this.width * this.height); index++) this.print(this.lastPrinted); break;
      case "r": {
        const low = clamp((numbers[1] || this.height) - 1, 0, this.height - 1);
        if (count - 1 < low) { this.top = count - 1; this.bottom = low; this.moveTo(0, this.originMode ? this.top : 0); }
        break;
      }
      case "s": this.saved = { ...this.cursor }; break;
      case "u": this.moveTo(this.saved.x, this.saved.y); break;
      case "n": return first === 6 ? `\x1b[${y + 1};${x + 1}R` : first === 5 ? "\x1b[0n" : "";
      case "c": return "\x1b[?6c";
    }
    return "";
  }

  private dropLines(count: number, from: number): void {
    const amount = clamp(count, 0, this.bottom - from + 1);
    this.screen.splice(from, amount);
    this.screen.splice(this.bottom - amount + 1, 0, ...emptyRows(amount, this.width));
  }
}
