import { bgRgb } from "./chat-accents.js";
import { codePieces, diffLanguage, paintCode, type DiffPainter, type DiffToken } from "./diff-code.js";
import { mixRgb, type Rgb } from "./rgb.js";
import { themeColors } from "./theme-landscape.js";
import { colorRgb, tokenAnsi, type ThemeSpec, type ThemeToken } from "./theme.js";

const RESET = "\x1b[0m";
const DARK_MARK_GAIN = 1.75;
const LIGHT_MARK_TINT = 0.22;
const CODE_INKS: Readonly<Partial<Record<DiffToken, ThemeToken>>> = {
  keyword: "toolDiffKeyword", declaration: "toolDiffDeclaration", function: "toolDiffFunction", type: "toolDiffFunction",
  property: "toolDiffFunction", string: "toolDiffString", number: "toolDiffNumber", literal: "toolDiffNumber", comment: "toolDiffComment",
};

export interface DiffPalette {
  readonly code: DiffPainter;
  readonly mark: (kind: "add" | "del", text: string) => string;
}

export function diffPalette(spec: ThemeSpec): DiffPalette {
  const { background, accent, light } = themeColors(spec);
  const markBg = (token: "toolDiffAdded" | "toolDiffRemoved"): Rgb => {
    const band = colorRgb(spec, spec.colors[`${token}Bg`]) ?? background;
    if (light) return mixRgb(band, colorRgb(spec, spec.colors[token]) ?? accent, LIGHT_MARK_TINT);
    const [red, green, blue] = band.map(value => Math.min(255, Math.round(value * DARK_MARK_GAIN)));
    return [red!, green!, blue!];
  };
  const added = bgRgb(markBg("toolDiffAdded")), removed = bgRgb(markBg("toolDiffRemoved")), text = tokenAnsi(spec, "text");
  return {
    code: (kind, value) => ((CODE_INKS[kind] && tokenAnsi(spec, CODE_INKS[kind])) || text) + value + RESET,
    mark: (kind, value) => (kind === "add" ? added : removed) + value + RESET,
  };
}

export function themeDiff(theme: { readonly diff?: unknown }): DiffPalette | undefined {
  const diff = theme.diff as DiffPalette | undefined;
  return diff && typeof diff === "object" ? diff : undefined;
}

export function paintFileLine(line: string, path: string, theme: { readonly diff?: DiffPalette; readonly silver: (text: string) => string }): string {
  const code = themeDiff(theme)?.code;
  return code ? paintCode(codePieces(line, diffLanguage(path)), { start: 0, end: line.length }, code) : theme.silver(line);
}
