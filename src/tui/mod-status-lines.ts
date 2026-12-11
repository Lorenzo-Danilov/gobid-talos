import type { TuiTheme } from "./branding.js";
import { fitLine, oneLine, plainText } from "./terminal-text.js";

export class ModStatusLines {
  private entries: ReadonlyMap<string, string> = new Map();
  constructor(private readonly changed: () => void, private readonly limit = 4) {}
  set(plugin: string, text: string): void {
    const clean = oneLine(plainText(text)).trim().slice(0, 400);
    const next = new Map(this.entries);
    if (clean) next.set(plugin, clean); else next.delete(plugin);
    if (next.size > this.limit && !this.entries.has(plugin)) return;
    if (this.entries.get(plugin) === next.get(plugin)) return;
    this.entries = next;
    this.changed();
  }
  lines(columns: number, theme: TuiTheme): string[] {
    return [...this.entries.values()].map(text => theme.dim(fitLine(text, Math.max(1, columns - 1))));
  }
}
