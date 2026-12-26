import { padLine } from "./terminal-text.js";

export class SurfaceRows {
  private painted = new Map<string, string>();
  private look = "";

  paint(rows: readonly string[], width: number, style: (row: string) => string): string[] {
    const look = width + "\0" + style(" "), known = look === this.look ? this.painted : new Map<string, string>(), painted = new Map<string, string>();
    const result = rows.map(row => {
      const ready = painted.get(row) ?? known.get(row) ?? style(padLine(row, width));
      painted.set(row, ready);
      return ready;
    });
    this.look = look;
    this.painted = painted;
    return result;
  }
}
