import { ageCommandRow } from "./shell-mode.js";
import { fitLine, plainText } from "./terminal-text.js";

const PROMPT_ROW = /^ (?:▌ )?› /;
const SPARE_ROWS = 1000;

interface MeasuredRow {
  readonly raw: string;
  prompt?: boolean;
  shown?: { readonly aged: boolean; readonly width: number | undefined; readonly text: string };
}

export class MeasuredRows {
  private readonly rows = new Map<number, MeasuredRow>();

  get size(): number { return this.rows.size; }

  keepWithin(rows: number): void {
    if (this.rows.size > rows + SPARE_ROWS) this.rows.clear();
  }

  private row(id: number, raw: string): MeasuredRow {
    const known = this.rows.get(id);
    if (known?.raw === raw) return known;
    const row: MeasuredRow = { raw };
    this.rows.set(id, row);
    return row;
  }

  isPrompt(id: number, raw: string): boolean {
    const row = this.row(id, raw);
    return row.prompt ??= raw.includes("\x1b[48;") && PROMPT_ROW.test(plainText(raw));
  }

  shown(id: number, raw: string, aged: boolean, width: number | undefined): string {
    const row = this.row(id, raw), known = row.shown;
    if (known && known.aged === aged && known.width === width) return known.text;
    const line = aged ? ageCommandRow(raw) : raw;
    const text = width === undefined ? line : fitLine(line, width);
    row.shown = { aged, width, text };
    return text;
  }
}
