import { padLine } from "./terminal-text.js";

export class SurfaceRows {
  private source: readonly string[] = [];
  private painted: readonly string[] = [];
  private look = "";

  paint(rows: readonly string[], width: number, style: (row: string) => string): string[] {
    const look = width + "\0" + style(" "), same = look === this.look, source = same ? this.source : [], painted = same ? this.painted : [];
    let moved: Map<string, string> | undefined;
    const result = rows.map((row, index) => {
      if (source[index] === row) return painted[index]!;
      moved ??= new Map(source.map((text, at) => [text, painted[at]!]));
      const ready = moved.get(row) ?? style(padLine(row, width));
      moved.set(row, ready);
      return ready;
    });
    this.look = look;
    this.source = rows;
    this.painted = result;
    return result;
  }
}
