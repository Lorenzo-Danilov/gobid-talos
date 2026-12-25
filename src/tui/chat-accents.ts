import { fgRgb, mixRgb, type Rgb } from "./rgb.js";
import { terminalWidth } from "./terminal-text.js";
import { themeColors } from "./theme-landscape.js";
import type { ThemeSpec } from "./theme.js";
import { colorRgb } from "./theme.js";
import { clamp01 } from "../core/values.js";

const RESET = "\x1b[0m";
const EDGE = "▌";
const HEADING_RULE = "━";
const EDGE_PERIOD = 20;
const EDGE_ROW_DELAY = 3;

export interface ChatAccents {
  readonly card: Rgb;
  readonly inlineCode: (text: string) => string;
  readonly codeHeader: (text: string) => string;
  readonly rule: (width: number, glyph?: string) => string;
  readonly diffMark: (kind: "add" | "del", text: string) => string;
  readonly thoughtTitle: (text: string) => string;
  readonly thought: (text: string) => string;
  readonly thoughtBar: (text: string) => string;
  readonly quoteBar: () => string;
  readonly glow: (light: number, text: string) => string;
  readonly edge: (row: number, frame: number, working: boolean) => string;
}

export const bgRgb = (c: Rgb): string => `\x1b[48;2;${c[0]};${c[1]};${c[2]}m`;

export function themeChat(theme: { readonly chat?: unknown }): ChatAccents | undefined {
  const chat = theme.chat as ChatAccents | undefined;
  return chat && typeof chat === "object" ? chat : undefined;
}

export function edgeLight(row: number, frame: number): number {
  return 0.5 + 0.5 * Math.cos(((frame - row * EDGE_ROW_DELAY) / EDGE_PERIOD) * 2 * Math.PI);
}

export function chatAccents(spec: ThemeSpec): ChatAccents {
  const { background, panel, text, accent, tint, neutral, light } = themeColors(spec);
  const composer = colorRgb(spec, spec.colors.composerBg) ?? panel;
  const quiet = mixRgb(background, text, 0.55);
  const codeBg = mixRgb(background, text, light ? 0.07 : 0.13);
  const codeInk = mixRgb(text, accent, light ? 0.6 : neutral ? 0.8 : 0.5);
  const headerBg = mixRgb(panel, tint, light ? 0.08 : neutral ? 0.09 : 0.14);
  const headerInk = neutral ? mixRgb(background, text, 0.82) : accent;
  const diffBg = (tint: "toolDiffAdded" | "toolDiffRemoved"): Rgb => {
    const base = colorRgb(spec, spec.colors[`${tint}Bg`]) ?? background;
    return mixRgb(base, colorRgb(spec, spec.colors[tint]) ?? accent, light ? 0.22 : 0.3);
  };
  const addedBg = diffBg("toolDiffAdded"), removedBg = diffBg("toolDiffRemoved");
  const paint = (color: Rgb, value: string): string => fgRgb(color) + value + RESET;
  return {
    card: mixRgb(composer, tint, neutral ? 0.04 : 0.07),
    inlineCode: value => bgRgb(codeBg) + fgRgb(codeInk) + value + RESET,
    codeHeader: value => `${bgRgb(headerBg)}${fgRgb(headerInk)}\x1b[1m${value}${RESET}`,
    rule: (width, glyph = HEADING_RULE) => {
      const cells = Math.max(0, Math.floor(width / Math.max(1, terminalWidth(glyph))));
      return Array.from({ length: cells }, (_, index) =>
        fgRgb(mixRgb(accent, background, 0.92 * (index / Math.max(1, cells - 1)))) + glyph).join("") + (cells ? RESET : "");
    },
    diffMark: (kind, value) => bgRgb(kind === "add" ? addedBg : removedBg) + value + RESET,
    thoughtTitle: value => `\x1b[1m${paint(mixRgb(text, tint, 0.6), value)}`,
    thought: value => `\x1b[3m${paint(mixRgb(background, text, light ? 0.8 : 0.74), value)}`,
    thoughtBar: value => paint(mixRgb(background, tint, neutral ? 0.35 : 0.55), value),
    quoteBar: () => paint(accent, "▎"),
    glow: (amount, value) => paint(mixRgb(quiet, accent, clamp01(amount)), value),
    edge: (row, frame, working) =>
      paint(working ? mixRgb(mixRgb(background, accent, 0.25), accent, edgeLight(row, frame)) : accent, EDGE),
  };
}
