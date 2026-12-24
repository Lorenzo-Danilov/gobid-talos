const NEEDS_FULL_PASS = /[\r\x1b\x9b]/;
const VISIBLE_START = /[^\s\x00-\x1f\x7f-\x9f]/;

export interface ReasoningRowsUpdate {
  readonly rows: readonly string[];
  readonly unchanged: number;
}

function lastParagraphStart(text: string, from: number): number {
  for (let at = text.lastIndexOf("\n"); at >= from; at = at ? text.lastIndexOf("\n", at - 1) : -1) {
    const next = text[at + 1];
    if (next !== undefined && VISIBLE_START.test(next) && text.slice(0, at).trim()) return at + 1;
  }
  return from;
}

export class ReasoningRows {
  private settled: string[] = [];
  private settledTo = 0;
  private layout = "";

  constructor(private readonly render: (text: string, part: "all" | "settled") => string[]) {}

  reset(): void {
    this.settled = [];
    this.settledTo = 0;
  }

  update(text: string, layout: string): ReasoningRowsUpdate {
    if (layout !== this.layout) { this.layout = layout; this.reset(); }
    if (NEEDS_FULL_PASS.test(text.slice(this.settledTo))) { this.reset(); return { rows: this.render(text, "all"), unchanged: 0 }; }
    const unchanged = this.settled.length, start = lastParagraphStart(text, this.settledTo);
    if (start > this.settledTo) {
      this.settled = [...this.settled, ...this.render(text.slice(this.settledTo, start), "settled")];
      this.settledTo = start;
    }
    return { rows: [...this.settled, ...this.render(text.slice(this.settledTo), "all")], unchanged };
  }
}
