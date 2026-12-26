import { createHash } from "node:crypto";
import { inlineText } from "./markdown-inline.js";
import { HORIZONTAL_STEP, HorizontalOffset, sliceCells } from "./horizontal-scroll.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { fitLine, plainText, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { showInvisibles } from "./visible-invisibles.js";

export const WIDE_BLOCK_HREF = "talos-wide:";
const MAX_BLOCKS = 200;
const blocks = new Map<string, { readonly source: string; readonly text: string }>();
const digest = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 20);

export function wideBlockHref(text: string, source = text, seed = source): string {
  const shared = digest(seed), known = blocks.get(shared);
  const key = !known || source.startsWith(known.source) || known.source.startsWith(source) ? shared : digest(source);
  blocks.delete(key);
  blocks.set(key, { source, text });
  if (blocks.size > MAX_BLOCKS) blocks.delete(blocks.keys().next().value!);
  return WIDE_BLOCK_HREF + key;
}
export const wideBlockText = (href: string): string | undefined => blocks.get(href.slice(WIDE_BLOCK_HREF.length))?.text;
export const isWide = (lines: readonly string[], width: number): boolean => lines.some(line => terminalWidth(line.replace(/\t/g, "    ")) > width);
export const wideBlockLabel = (): string => "[ " + tr("apri senza a capo", "open unwrapped") + " ]";

export function plainTable(rows: readonly (readonly string[])[]): string {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map(row => terminalWidth(row[column] ?? ""))));
  const line = (row: readonly string[]): string => widths.map((width, column) => (row[column] ?? "") + " ".repeat(Math.max(0, width - terminalWidth(row[column] ?? "")))).join("   ").trimEnd();
  return [line(rows[0] ?? []), widths.map(width => "─".repeat(width)).join("   "), ...rows.slice(1).map(line)].join("\n");
}

export function wideTableHref(rows: readonly (readonly string[])[], width: number): string | undefined {
  const cells = rows.map(row => row.map(cell => plainText(inlineText(cell)))), text = plainTable(cells);
  if (!isWide(text.split("\n"), width)) return undefined;
  const lines = cells.map(row => row.join("|"));
  return wideBlockHref(text, lines.join("\n"), lines.slice(0, 2).join("\n"));
}

export class WideBlockScreen implements TerminalScreen {
  private readonly lines: readonly string[];
  private readonly widest: number;
  private readonly horizontal = new HorizontalOffset();
  private top = 0;
  private page = 1;

  constructor(private readonly text: string, private readonly options: { readonly copy: (text: string) => void; readonly muted?: (text: string) => string }) {
    this.lines = plainText(showInvisibles(text)).split("\n");
    this.widest = this.lines.reduce((widest, line) => Math.max(widest, terminalWidth(line)), 0);
  }

  key(text: string, key: ScreenKey): "close" | void {
    if (key.name === "escape" || text === "q" || key.ctrl && key.name === "c") return "close";
    if (text === "c") { this.options.copy(this.text); return "close"; }
    if (key.name === "left" || key.name === "right") { this.horizontal.move(key.name === "left" ? -HORIZONTAL_STEP : HORIZONTAL_STEP); return; }
    if (key.name === "home" || key.name === "end") { this.horizontal.move(key.name === "home" ? -Infinity : Infinity); return; }
    const steps: Readonly<Record<string, number>> = { up: -1, down: 1, pageup: -this.page, pagedown: this.page };
    const step = steps[key.name ?? ""];
    if (step !== undefined) this.scroll(step);
  }

  scroll(delta: number): void { this.top = Math.max(0, Math.min(Math.max(0, this.lines.length - this.page), this.top + delta)); }
  scrollHorizontal(direction: -1 | 1): void { this.horizontal.move(direction * HORIZONTAL_STEP); }

  render(width: number, height: number): readonly string[] {
    const muted = this.options.muted ?? ((text: string) => text), room = Math.max(1, width - 3);
    this.page = Math.max(1, height - 2);
    this.scroll(0);
    const offset = this.horizontal.fit(this.widest, room);
    const place = tr("righe {from}-{to} di {total} · colonna {column}", "rows {from}-{to} of {total} · column {column}", {
      from: this.top + 1, to: Math.min(this.lines.length, this.top + this.page), total: this.lines.length, column: offset + 1 });
    return [
      fitLine(" " + muted(place), Math.max(1, width - 1)),
      ...Array.from({ length: this.page }, (_, index) => this.lines[this.top + index] === undefined ? "" : " " + sliceCells(this.lines[this.top + index]!, offset, room)),
      fitLine(" " + muted(tr("←→ o rotella laterale: di lato · ↑↓ scorri · C copia · Esc chiudi", "←→ or side wheel: sideways · ↑↓ scroll · C copy · Esc close")), Math.max(1, width - 1)),
    ].slice(0, height);
  }
}
