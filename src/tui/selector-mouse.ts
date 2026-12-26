import { takeThemeReplies } from "./theme-follow.js";

interface MouseEvent { button: number; x: number; y: number; press: boolean }

export class SelectorMouseInput {
  private pending = "";
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly text: (text: string) => void,
    private readonly mouse: (event: MouseEvent) => void,
    private readonly focus: (focused: boolean) => void = () => {}) {}

  push(chunk: string): void {
    if (this.timer) clearTimeout(this.timer);
    let rest = takeThemeReplies(this.pending + chunk).rest;
    this.pending = "";
    while (rest) {
      const start = /\x1b\[(?:<|I|O)/.exec(rest)?.index ?? -1;
      if (start < 0) {
        const suffix = rest.endsWith("\x1b[") ? 2 : rest.endsWith("\x1b") ? 1 : 0;
        if (suffix) {
          if (rest.length > suffix) this.text(rest.slice(0, -suffix));
          this.pending = rest.slice(-suffix);
          this.timer = setTimeout(() => {
            const key = this.pending;
            this.pending = "";
            this.text(key);
          }, 35);
        } else this.text(rest);
        return;
      }
      if (start) this.text(rest.slice(0, start));
      rest = rest.slice(start);
      if (rest.startsWith("\x1b[I") || rest.startsWith("\x1b[O")) {
        this.focus(rest[2] === "I"); rest = rest.slice(3); continue;
      }
      const match = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest);
      if (match) {
        this.mouse({ button: Number(match[1]), x: Number(match[2]), y: Number(match[3]), press: match[4] === "M" });
        rest = rest.slice(match[0].length);
      } else if (/^\x1b\[<[\d;]*$/.test(rest) && rest.length < 48) {
        this.pending = rest;
        this.timer = setTimeout(() => { this.pending = ""; }, 250);
        return;
      } else {
        rest = rest.slice(3);
      }
    }
  }

  dispose(): void { if (this.timer) clearTimeout(this.timer); this.pending = ""; }
}

export function selectorOverlayTop(rows: number, renderedRows: number): number {
  return renderedRows >= rows - 1 ? 1 : rows - Math.min(renderedRows, rows - 1) + 1;
}

export function selectorMouseIndex(o: { x: number; y: number; rows: number; columns: number;
  renderedRows: number; count: number; index: number; pageSize: number; headerRows?: number; rowHeight?: number }): number | null {
  const top = selectorOverlayTop(o.rows, o.renderedRows);
  const y = o.y - top - (o.headerRows ?? 1);
  const row = Math.floor(y / (o.rowHeight ?? 1));
  if (o.x < 1 || o.x > o.columns + 1 || row < 0 || row >= Math.min(o.count, o.pageSize)) return null;
  const start = Math.max(0, Math.min(o.index - Math.floor(o.pageSize / 2), o.count - o.pageSize));
  return start + row;
}
