import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { tr } from "./i18n.js";
import { backdropText, fitLine, overlayRow, plainText, terminalWidth, wrapText } from "./terminal-text.js";

export const DETAIL_HREF = "talos-detail:";
const MAX_ENTRIES = 200;
const PANEL = "\x1b[48;2;29;40;52m";
const TEXT = "\x1b[38;2;232;235;239m";
const MUTED = "\x1b[38;2;140;148;160m";
const ACCENT = "\x1b[38;2;254;196;66m";
const BACKDROP = "\x1b[38;2;70;76;86m";
const RESET = "\x1b[0m";

export interface DetailEntry {
  readonly title: string;
  readonly subtitle?: string;
  readonly meta?: string;
  readonly screen?: (backdrop: readonly string[], close: () => void) => TerminalScreen;
  readonly body: (width: number) => readonly string[];
  readonly panel?: string;
}

const entries = new Map<number, DetailEntry>();
let nextId = 1;

export function registerDetail(entry: DetailEntry): string {
  const id = nextId++;
  entries.set(id, entry);
  for (const key of entries.keys()) { if (entries.size <= MAX_ENTRIES) break; entries.delete(key); }
  return DETAIL_HREF + id;
}

export function detailEntry(href: string): DetailEntry | undefined {
  return href.startsWith(DETAIL_HREF) ? entries.get(Number(href.slice(DETAIL_HREF.length))) : undefined;
}

export function plainDetailBody(text: string): (width: number) => readonly string[] {
  return width => text.split("\n").flatMap(line => line.trim() ? wrapText(line.trimEnd(), width, true) : [""]);
}

export class DetailModalScreen implements TerminalScreen {
  private offset = 0;
  private page = 1;
  private total = 0;
  private readonly backdrop: readonly string[];
  constructor(private readonly entry: DetailEntry, backdrop: readonly string[] = []) {
    this.backdrop = backdrop.map(row => backdropText(row));
  }

  key(_text: string, key: ScreenKey): "close" | void {
    if (key.name === "escape" || key.name === "q" || key.name === "return" || key.ctrl && key.name === "c") return "close";
    const steps: Record<string, number> = { up: -1, down: 1, pageup: -this.page, pagedown: this.page, home: -Infinity, end: Infinity };
    const step = key.name ? steps[key.name] : undefined;
    if (step !== undefined) this.scroll(step);
    else if (key.name === "space") this.scroll(this.page);
  }

  scroll(delta: number): void {
    const limit = Math.max(0, this.total - this.page);
    this.offset = Math.max(0, Math.min(limit, this.offset + (Number.isFinite(delta) ? delta : delta > 0 ? limit : -this.offset)));
  }

  render(width: number, height: number): readonly string[] {
    const rows = Array.from({ length: height }, (_, index) => BACKDROP + fitLine(this.backdrop[index] ?? "", Math.max(1, width - 1)) + RESET);
    const boxWidth = Math.max(20, Math.min(100, width - 6));
    const inner = boxWidth - 4;
    const panel = this.entry.panel ?? PANEL;
    const line = (content = "", color = TEXT): string => {
      const fitted = fitLine(content, inner);
      const filled = fitted.replace(/\x1b\[0?m/g, RESET + panel + color);
      return panel + color + "  " + filled + " ".repeat(Math.max(0, inner - terminalWidth(fitted))) + "  " + RESET;
    };
    const body = this.entry.body(inner);
    this.total = body.length;
    const head = [line(), line("\x1b[1m" + plainText(this.entry.title) + "\x1b[22m"),
      ...(this.entry.subtitle ? [line(plainText(this.entry.subtitle), MUTED)] : []),
      ...(this.entry.meta ? [line(plainText(this.entry.meta), ACCENT)] : []), line("─".repeat(inner), MUTED)];
    const maxBody = Math.max(1, Math.min(body.length, height - head.length - 4));
    this.page = maxBody;
    this.scroll(0);
    const position = body.length > maxBody ? `  ${this.offset + 1}-${Math.min(body.length, this.offset + maxBody)}/${body.length}` : "";
    const footer = [line(), line(tr("↑↓ PgSu/PgGiù scorri · Esc chiudi", "↑↓ PgUp/PgDn scroll · Esc close") + position, MUTED)];
    const box = [...head, ...body.slice(this.offset, this.offset + maxBody).map(row => line(row)), ...footer];
    const top = Math.max(0, Math.floor((height - box.length) / 2));
    const left = Math.max(0, Math.floor((width - boxWidth) / 2));
    box.forEach((row, index) => { if (top + index < height) rows[top + index] = overlayRow(this.backdrop[top + index] ?? "", left, row, boxWidth, width, BACKDROP); });
    return rows;
  }
}
