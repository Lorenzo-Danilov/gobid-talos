import { withKeys } from "./key-bindings.js";
import type { AgentSession } from "./agent-sessions.js";
import { ink, type PanelPalette } from "./panel-kit.js";
import { sessionTabTitle } from "./session-tabs.js";
import { fitLine, hyperlink, oneLine, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";

export const SPLIT_MIN_COLUMNS = 110;
const SPLIT_MIN_ROWS = 16;
const LINK = "talos-split:";
const LINK_END = "\x1b]8;;\x1b\\";
const RESET = "\x1b[0m" + LINK_END;
const OWN_LINKS = /\x1b\]8;;talos-[^\x1b\x07]*(?:\x1b\\|\x07)/g;

export type SplitAction = "toggle" | "swap";
export interface SplitSlot { readonly id: string; readonly columns: number }
export interface SplitFrame { readonly width: number; readonly top: number; readonly columns: number; readonly rule: string }

export function splitKeyAction(key: { readonly name?: string; readonly meta?: boolean; readonly ctrl?: boolean }): SplitAction | undefined {
  if (!key.meta || key.ctrl) return undefined;
  return key.name === "l" ? "toggle" : key.name === "x" ? "swap" : undefined;
}

export function splitLinkAction(href: string): SplitAction | undefined {
  return href === LINK + "toggle" ? "toggle" : href === LINK + "swap" ? "swap" : undefined;
}

export class SplitView {
  private companion: string | undefined;
  private viewed = "main";
  private offset = 0;
  private limit = 0;
  private visible = false;

  get other(): string | undefined { return this.companion; }
  get shown(): boolean { return this.visible; }

  open(id: string): void { this.companion = id; this.offset = 0; }
  close(): void { this.companion = undefined; this.visible = false; }

  slot(viewed: string, columns: number, rows: number, live: (id: string) => boolean): SplitSlot | undefined {
    if (this.companion === viewed) { this.companion = this.viewed === viewed ? undefined : this.viewed; this.offset = 0; }
    this.viewed = viewed;
    if (this.companion !== undefined && !live(this.companion)) this.companion = undefined;
    this.visible = this.companion !== undefined && columns >= SPLIT_MIN_COLUMNS && rows >= SPLIT_MIN_ROWS;
    return this.visible ? { id: this.companion!, columns: Math.floor((columns - 2) / 2) } : undefined;
  }

  hide(): undefined { this.visible = false; return undefined; }

  scroll(delta: number): boolean {
    if (!this.visible) return false;
    this.offset = Math.max(0, Math.min(this.limit, this.offset + delta));
    return true;
  }

  window<T>(settled: readonly T[], tail: readonly T[], height: number): readonly T[] {
    const total = settled.length + tail.length;
    this.limit = Math.max(0, total - height);
    this.offset = Math.min(this.offset, this.limit);
    const end = total - this.offset, start = Math.max(0, end - height);
    return [...settled.slice(start, end), ...tail.slice(Math.max(0, start - settled.length), Math.max(0, end - settled.length))];
  }

  header(session: AgentSession, columns: number, palette: PanelPalette): string {
    const swap = hyperlink(LINK + "swap", ink(palette.accent, tr("Scambia", "Swap") + withKeys(" Alt+X")));
    const close = hyperlink(LINK + "toggle", ink(palette.accent, tr("Chiudi", "Close") + withKeys(" Alt+L")));
    const buttons = swap + "  " + close, room = Math.max(1, columns - terminalWidth(buttons) - 4);
    const activity = session.running ? " · " + (oneLine(session.activity) || tr("Al lavoro", "Working")) : "";
    const title = fitLine((session.running ? "● " : "") + sessionTabTitle(session) + activity, room);
    return ink(palette.text, title) + " ".repeat(Math.max(1, columns - terminalWidth(title) - terminalWidth(buttons) - 1)) + buttons;
  }

  compose(frame: readonly string[], body: readonly string[], o: SplitFrame): string[] {
    return frame.map((row, index) => {
      if (index < o.top) return row;
      const left = fitLine(row, o.columns - 1);
      const line = body[index - o.top] ?? "";
      const right = fitLine(index === o.top ? line : line.replace(OWN_LINKS, LINK_END), o.width - o.columns - 2);
      return left + " ".repeat(Math.max(0, o.columns - terminalWidth(left))) + RESET + "\x1b[" + (o.columns + 1) + "G" + o.rule + "│\x1b[0m " + right + RESET;
    });
  }
}
