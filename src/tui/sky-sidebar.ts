import type { TuiTheme } from "./branding.js";
import { DEFAULT_PALETTE, PET_INK, panelPixels, textBands, type LandscapePalette } from "./pet-landscape.js";
import { fgRgb, mixRgb, type Rgb } from "./rgb.js";
import { plainText, terminalWidth } from "./terminal-text.js";

const TOKEN = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;:?]*[ -/]*[@-~]|[^\x1b]+|\x1b/g;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const paint = (rgb: Rgb) => (text: string): string => `${fgRgb(rgb)}${text}\x1b[39m`;
const bgRgb = (rgb: Rgb): string => `\x1b[48;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
const sameRgb = (a: Rgb, b: Rgb): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const INK_PARAMS = `38;2;${PET_INK.join(";")}`;

function nextStyle(style: string, token: string): string {
  const params = token.slice(2, -1).split(";");
  let base = style, kept: string[] = [];
  for (let i = 0; i < params.length; i++) {
    const param = params[i]!;
    if (param === "" || param === "0") { base = ""; kept = []; continue; }
    if (param === "38" || param === "48") {
      const size = params[i + 1] === "2" ? 5 : params[i + 1] === "5" ? 3 : 1;
      kept.push(params.slice(i, i + size).join(";"));
      i += size - 1;
      continue;
    }
    kept.push(param === "39" ? INK_PARAMS : param);
  }
  return kept.length ? base + `\x1b[${kept.join(";")}m` : base;
}

export function skySidebarTheme(base: TuiTheme, palette: LandscapePalette = DEFAULT_PALETTE): TuiTheme {
  const muted = palette.muted, dark = palette.dark;
  return {
    ...base,
    silver: paint(PET_INK), accent: paint(PET_INK), muted: paint(muted), dark: paint(dark), dim: paint(dark),
    green: paint([20, 96, 34]), red: paint([168, 24, 24]), yellow: paint([128, 82, 0]),
    contextInks: {
      messages: fgRgb([28, 70, 150]), tools: fgRgb([150, 60, 10]), mcp: fgRgb([10, 100, 80]), archived: fgRgb([80, 60, 130]),
      system: fgRgb(muted), buffer: fgRgb(dark),
    },
  };
}

function textSpan(text: string): readonly [number, number] | null {
  let x = 0, first = -1, last = -1;
  for (const char of text) {
    const cells = terminalWidth(char);
    if (char !== " " && cells) { if (first < 0) first = x; last = x + cells - 1; }
    x += cells;
  }
  return first < 0 ? null : [first, last];
}

function composeRow(row: string, top: readonly Rgb[], bottom: readonly Rgb[], width: number): string {
  const span = textSpan(plainText(row));
  let out = "", painted = "", style = "", x = 0, full = false;
  const put = (state: string, glyph: string): void => {
    if (state !== painted) { out += "\x1b[0m" + state; painted = state; }
    out += glyph;
  };
  const scene = (at: number): void => {
    const upper = top[at]!, lower = bottom[at]!;
    if (sameRgb(upper, lower)) put(bgRgb(lower), " ");
    else put(fgRgb(upper) + bgRgb(lower), "▀");
  };
  for (const match of row.matchAll(TOKEN)) {
    const token = match[0];
    if (token.startsWith("\x1b]")) { out += token; continue; }
    if (token.startsWith("\x1b")) {
      if (token.startsWith("\x1b[") && token.endsWith("m")) style = nextStyle(style, token);
      continue;
    }
    const text = token.replace(/\t/g, "    ").replace(/[\x00-\x1f\x7f-\x9f]/g, "");
    for (const { segment } of graphemes.segment(text)) {
      const cells = terminalWidth(segment);
      if (full || !cells) continue;
      if (x + cells > width) { full = true; continue; }
      if (segment === " " && (!span || x < span[0] || x > span[1])) scene(x);
      else put(fgRgb(PET_INK) + style + bgRgb(mixRgb(top[x]!, bottom[x]!, 0.5)), segment);
      x += cells;
    }
  }
  for (; x < width; x++) scene(x);
  return out + "\x1b[0m";
}

/** Last painted column: the sky is still, so a redraw with the same text, width and colours reuses it. */
let painted: { readonly key: string; readonly rows: readonly string[] } | null = null;

export function skySidebarRows(rows: readonly string[], width: number, palette: LandscapePalette = DEFAULT_PALETTE): readonly string[] {
  const w = Math.max(1, Math.floor(width));
  if (!rows.length) return [];
  const key = JSON.stringify([w, palette, rows]);
  if (painted?.key === key) return painted.rows;
  const plain = rows.map(row => plainText(row));
  const pixels = panelPixels(w, rows.length * 2, textBands(plain, w), palette);
  const out = Object.freeze(rows.map((row, y) => composeRow(row, pixels[y * 2]!, pixels[y * 2 + 1]!, w)));
  painted = { key, rows: out };
  return out;
}
