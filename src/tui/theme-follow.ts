import { backgroundModeFromRgb } from "./term-bg.js";
import type { ThemeMode } from "./theme.js";

const BACKGROUND = /\x1b\]11;rgb:([0-9a-fA-F]+)\/([0-9a-fA-F]+)\/([0-9a-fA-F]+)(?:\x07|\x1b\\)/g;
const SCHEME = /\x1b\[\?997;([12])n/g;
const PARTIAL = /\x1b\](?:1(?:1(?:;[^\x07\x1b]{0,40}\x1b?)?)?)?$/;
const ASK_EVERY_MS = 2000, ANSWER_MS = 1500;

export function takeThemeReplies(text: string): { readonly rest: string; readonly mode?: ThemeMode } {
  if (!text.includes("\x1b]11;") && !text.includes("\x1b[?997;")) return { rest: text };
  let mode: ThemeMode | undefined;
  const rest = text.replace(BACKGROUND, (_reply, red: string, green: string, blue: string) => { mode = backgroundModeFromRgb(red, green, blue); return ""; })
    .replace(SCHEME, (_reply, scheme: string) => { mode = scheme === "2" ? "light" : "dark"; return ""; });
  return { rest, ...(mode ? { mode } : {}) };
}

export class ThemeFollow {
  private askedAt = -Infinity;
  private held = "";
  private on = false;
  constructor(private readonly options: {
    readonly wanted: () => boolean;
    readonly answers: () => boolean;
    readonly write: (text: string) => void;
    readonly changed: (mode: ThemeMode) => void;
    readonly now?: () => number;
  }) {}

  private now(): number { return (this.options.now ?? Date.now)(); }

  start(): void {
    if (!this.options.wanted() || this.on) return;
    this.on = true;
    this.options.write("\x1b[?2031h");
    this.ask();
  }

  stop(): void {
    if (this.on) this.options.write("\x1b[?2031l");
    this.on = false; this.held = "";
  }

  focused(): void {
    if (this.options.wanted() && !this.on) this.start(); else this.ask();
  }

  take(chunk: string): string {
    const waiting = this.now() - this.askedAt < ANSWER_MS, text = (waiting ? this.held : "") + chunk;
    this.held = "";
    const { rest, mode } = takeThemeReplies(text), partial = waiting ? PARTIAL.exec(rest) : null;
    if (partial) this.held = partial[0];
    if (mode && this.options.wanted()) this.options.changed(mode);
    return partial ? rest.slice(0, partial.index) : rest;
  }

  private ask(): void {
    if (!this.on || !this.options.wanted() || !this.options.answers() || this.now() - this.askedAt < ASK_EVERY_MS) return;
    this.askedAt = this.now();
    this.options.write("\x1b]11;?\x07");
  }
}
