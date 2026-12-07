import { fitLine, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import type { QueueStyle } from "./queue-screen.js";

export interface PanelInputOptions {
  readonly signal?: AbortSignal;
  readonly panelTitle?: string;
  readonly initialValue?: string;
  readonly maxLength?: number;
  readonly secret?: boolean;
  readonly placeholder?: string;
  readonly hint?: string;
}

export function renderInputPanel(opts: { title: string; label: string; error?: string; hint?: string; padded?: boolean; inputStyle?: (text: string) => string; length: number; maxLength?: number;
  columns: number; rows: number; input: readonly string[]; cursorRow: number; cursorCol: number; style?: QueueStyle }) {
  const width = Math.max(1, opts.columns - 2), height = Math.max(1, opts.rows);
  const muted = opts.style?.muted ?? ((text: string) => text);
  const heading = opts.style?.heading ?? ((text: string) => text);
  const row = (text: string) => " " + fitLine(text, width);
  const divider = row(muted("─".repeat(width)));
  const frame = Array.from({ length: height }, () => "");
  frame[0] = row(heading(opts.title));
  if (height > 1) frame[1] = divider;
  if (height >= 10) frame[3] = row(muted(opts.label));
  const hints = height >= 14 && opts.hint ? wrapText(opts.hint, Math.max(1, width - 1), true).slice(0, 2) : [];
  hints.forEach((text, index) => { frame[4 + index] = row(muted(text)); });
  const padded = !!opts.padded && height >= 14;
  const inputStart = height >= 10 ? 5 + hints.length + (padded ? 1 : 0) : Math.min(2, height - 1);
  const available = Math.max(1, height - inputStart - 3 - (padded ? 1 : 0));
  const offset = Math.max(0, opts.cursorRow - available + 1);
  for (let i = 0; i < available; i++) if (inputStart + i < height) frame[inputStart + i] = fitLine(opts.input[offset + i] ?? "", opts.columns - 1);
  if (padded) {
    const blank = " " + (opts.inputStyle?.(" ".repeat(Math.max(0, opts.columns - 3))) ?? " ".repeat(Math.max(0, opts.columns - 3)));
    frame[inputStart - 1] = blank;
    const end = Math.min(height - 4, inputStart + Math.max(1, Math.min(available, opts.input.length - offset)));
    frame[end] = blank;
  }
  if (height > 6) {
    frame[height - 3] = divider;
    frame[height - 2] = row(muted(opts.error || tr("Invio salva · Esc annulla", "Enter save · Esc cancel")));
    frame[height - 1] = row(muted(`${opts.length}${opts.maxLength ? ` / ${opts.maxLength}` : ""} ${tr("caratteri", "characters")}`));
  }
  return { lines: frame, cursorRow: Math.min(height, inputStart + opts.cursorRow - offset + 1), cursorCol: opts.cursorCol };
}
