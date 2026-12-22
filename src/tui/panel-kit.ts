import { GOBIDGROUP_DARK, colorRgb, type ThemeSpec, type ThemeToken } from "./theme.js";
import { fgRgb, mixRgb, type Rgb } from "./rgb.js";
import { fitLine, terminalWidth, wrapText } from "./terminal-text.js";
import { themeColors } from "./theme-landscape.js";

export interface PanelPalette {
  readonly light: boolean;
  readonly neutral: boolean;
  readonly base: Rgb;
  readonly card: Rgb;
  readonly header: Rgb;
  readonly chip: Rgb;
  readonly line: Rgb;
  readonly text: Rgb;
  readonly muted: Rgb;
  readonly faint: Rgb;
  readonly accent: Rgb;
  readonly primary: Rgb;
  readonly onPrimary: Rgb;
  readonly focus: Rgb;
  readonly success: Rgb;
  readonly warning: Rgb;
  readonly error: Rgb;
}

export interface Span {
  readonly text: string;
  readonly fg?: Rgb;
  readonly bg?: Rgb;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
}

const monochrome = (c: Rgb): boolean => Math.max(...c) - Math.min(...c) < 24;

export function columnRuleAnsi(spec: ThemeSpec): string {
  return fgRgb(panelPalette(spec).line);
}

export function panelPalette(spec: ThemeSpec = GOBIDGROUP_DARK): PanelPalette {
  const light = spec.mode === "light";
  const color = (token: ThemeToken, fallback: Rgb): Rgb => colorRgb(spec, spec.colors[token]) ?? fallback;
  const base = color("background", light ? [245, 244, 238] : [19, 27, 36]);
  const text = color("text", light ? [28, 32, 36] : [232, 235, 239]);
  const primary = color("selectedBg", text);
  const onPrimary = color("selectedText", base);
  const accent = [base, text, primary, onPrimary].every(monochrome) ? text : color("accent", text);
  const neutral = Boolean(themeColors(spec).neutral);
  const step = (amount: number): Rgb => mixRgb(base, text, amount);
  return {
    light, neutral, base, text, accent, primary, onPrimary,
    card: step(light ? 0.035 : 0.05), header: step(light ? 0.07 : 0.1), chip: step(light ? 0.11 : 0.16), line: step(light ? 0.18 : 0.22),
    muted: color("muted", step(0.6)), faint: step(0.42),
    focus: mixRgb(base, neutral ? text : accent, light ? 0.14 : 0.2),
    success: color("success", [120, 190, 130]), warning: color("warning", [220, 190, 110]), error: color("error", [230, 130, 130]),
  };
}

export const DEFAULT_PANEL_PALETTE = panelPalette();

export const bgRgb = (c: Rgb): string => `\x1b[48;2;${c[0]};${c[1]};${c[2]}m`;

export function spanWidth(spans: readonly Span[]): number {
  return spans.reduce((sum, span) => sum + terminalWidth(span.text), 0);
}

export function paintSpans(spans: readonly Span[], width: number, fill: Rgb, ink: Rgb): string {
  let out = "", used = 0;
  for (const span of spans) {
    if (used >= width || !span.text) continue;
    const text = fitLine(span.text, width - used, false);
    used += terminalWidth(text);
    out += "\x1b[0m" + bgRgb(span.bg ?? fill) + fgRgb(span.fg ?? ink)
      + (span.bold ? "\x1b[1m" : "") + (span.italic ? "\x1b[3m" : "") + (span.underline ? "\x1b[4m" : "") + text;
  }
  return out + "\x1b[0m" + bgRgb(fill) + " ".repeat(Math.max(0, width - used)) + "\x1b[0m";
}

export function spread(left: readonly Span[], right: readonly Span[], width: number): readonly Span[] {
  return [...left, { text: " ".repeat(Math.max(1, width - spanWidth(left) - spanWidth(right))) }, ...right];
}

export function clipSpans(spans: readonly Span[], width: number, ellipsis = true): readonly Span[] {
  if (spanWidth(spans) <= width) return spans;
  const out: Span[] = [];
  let left = Math.max(0, width - (ellipsis ? 1 : 0));
  for (const span of spans) {
    if (left <= 0) break;
    const text = fitLine(span.text, left, false);
    out.push({ ...span, text });
    left -= terminalWidth(text);
  }
  if (ellipsis && width > 0) out.push({ ...(out.at(-1) ?? {}), text: "…" });
  return out;
}

export function keyHints(pairs: readonly (readonly [string, string])[], p: PanelPalette): readonly Span[] {
  return pairs.flatMap(([key, label], index) => [
    ...(index ? [{ text: "  " }] : []),
    { text: " " + key + " ", bg: p.chip, fg: p.text, bold: true }, { text: " " + label, fg: p.muted },
  ]);
}

export function fitKeyHints(pairs: readonly (readonly [string, string])[], p: PanelPalette, width: number): readonly Span[] {
  for (let count = pairs.length; count > 0; count--) {
    const spans = keyHints(pairs.slice(0, count), p);
    if (spanWidth(spans) <= width) return spans;
  }
  return [];
}

export function scrollMark(row: number, rows: number, offset: number, total: number, p: PanelPalette): Span {
  if (total <= rows || rows <= 0) return { text: " " };
  const size = Math.max(1, Math.round(rows * rows / total));
  const start = Math.round((rows - size) * offset / Math.max(1, total - rows));
  return row >= start && row < start + size ? { text: "┃", fg: p.accent } : { text: "│", fg: p.line };
}

export function detailCard(lines: readonly { readonly text: string; readonly tone?: "title" | "muted" | "accent" | "chip" }[], width: number, p: PanelPalette): readonly Span[][] {
  const inner = Math.max(1, width - 4);
  return lines.flatMap((line): Span[][] => {
    if (line.tone === "chip") return [[{ text: "  " }, { text: " " + fitLine(line.text, inner - 2, true) + " ", bg: p.chip, fg: p.text }]];
    return (line.text ? wrapText(line.text, inner, true) : [""]).map(row => [{ text: "  " },
      { text: row, fg: line.tone === "muted" ? p.muted : line.tone === "accent" ? p.accent : p.text, bold: line.tone === "title" }]);
  });
}

export function toneColor(tone: "action" | "success" | "error" | undefined, p: PanelPalette): Rgb | undefined {
  return tone === "action" ? p.accent : tone === "success" ? p.success : tone === "error" ? p.error : undefined;
}

export function filledRow(text: string, width: number, fill: Rgb, ink: Rgb): string {
  const face = bgRgb(fill) + fgRgb(ink);
  const fitted = fitLine(text, width);
  return "\x1b[0m" + face + fitted.replace(/\x1b\[0?m/g, "\x1b[0m" + face) + " ".repeat(Math.max(0, width - terminalWidth(fitted))) + "\x1b[0m";
}

export function chipFace(text: string, on: boolean, p: PanelPalette): string {
  return (on ? bgRgb(p.primary) + fgRgb(p.onPrimary) + "\x1b[1m" : bgRgb(p.chip) + fgRgb(p.text)) + text + "\x1b[0m";
}

export function ink(color: Rgb, text: string): string {
  return fgRgb(color) + text + "\x1b[39m";
}

export function themePanel(theme: { readonly panel?: unknown }): PanelPalette {
  const panel = theme.panel as PanelPalette | undefined;
  return panel && typeof panel === "object" && Array.isArray(panel.base) ? panel : DEFAULT_PANEL_PALETTE;
}

export function bandRow(p: PanelPalette, width: number, title: string, right = ""): string {
  return paintSpans(spread([{ text: " ◆ ", fg: p.accent }, { text: title, bold: true }], right ? [{ text: right + " ", fg: p.muted }] : [], width), width, p.header, p.text);
}

export function ruleRow(p: PanelPalette, width: number): string {
  return paintSpans([{ text: "─".repeat(Math.max(0, width)), fg: p.line }], width, p.base, p.text);
}

export function focusRow(text: string, width: number, p: PanelPalette): string {
  return filledRow("\x1b[1m" + text.replace(/\x1b\[0?m/g, "$&\x1b[1m"), width, p.focus, p.text);
}

export function hintPairs(text: string): readonly (readonly [string, string])[] {
  return text.split(" · ").map(part => part.trim()).filter(Boolean).map(part => {
    const match = /^(\S+(?: \/ \S+)*) (.+)$/.exec(part);
    return match ? [match[1]!, match[2]!] as const : [part, ""] as const;
  });
}

export function hintRow(p: PanelPalette, width: number, text: string, right = ""): string {
  const tail: Span[] = right ? [{ text: right + " ", fg: p.faint }] : [];
  const keys = fitKeyHints(hintPairs(text), p, Math.max(0, width - spanWidth(tail) - 2));
  return paintSpans(spread([{ text: " " }, ...keys], tail, width), width, p.base, p.text);
}
