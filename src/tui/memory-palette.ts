import { colorRgb, type ThemeSpec, type ThemeToken } from "./theme.js";
import { isMonochrome, fgRgb, mixRgb, bgRgb } from "./rgb.js";

type Rgb = readonly [number, number, number];

export interface MemoryPalette {
  readonly panel: string;
  readonly header: string;
  readonly text: string;
  readonly muted: string;
  readonly link: string;
  readonly linkOn: string;
  readonly chip: string;
  readonly chipOn: string;
  readonly chipOff: string;
  readonly button: string;
  readonly backdrop: string;
  readonly error: string;
  readonly types: Readonly<Record<string, string>>;
  readonly marks?: Readonly<Record<string, string>>;
  readonly accent?: string;
}

const TYPE_HUES: Readonly<Record<string, Rgb>> = {
  project: [92, 150, 235], feedback: [235, 150, 72], user: [86, 196, 124], reference: [170, 130, 235],
};

export const DEFAULT_MEMORY_PALETTE: MemoryPalette = memoryPaletteFrom(
  [19, 27, 36], [232, 235, 239], [140, 150, 164], [254, 196, 66], [219, 227, 237], [18, 32, 42], [255, 128, 128], "dark");

function memoryPaletteFrom(base: Rgb, text: Rgb, muted: Rgb, accent: Rgb, selectedBg: Rgb, selectedText: Rgb, error: Rgb, mode: "dark" | "light"): MemoryPalette {
  const dark = mode === "dark";
  const panel = mixRgb(base, text, dark ? 0.09 : 0.05);
  const header = mixRgb(base, text, dark ? 0.16 : 0.10);
  const chip = mixRgb(base, text, dark ? 0.24 : 0.16);
  const button = bgRgb(selectedBg) + fgRgb(selectedText);
  const types = Object.fromEntries(Object.entries(TYPE_HUES).map(([name, hue]) =>
    [name, bgRgb(mixRgb(header, hue, dark ? 0.32 : 0.22)) + fgRgb(dark ? mixRgb(text, hue, 0.3) : mixRgb(text, hue, 0.55))]));
  const marks = Object.fromEntries(Object.entries(TYPE_HUES).map(([name, hue]) => [name, fgRgb(mixRgb(text, hue, dark ? 0.8 : 0.7))]));
  return {
    marks, accent: fgRgb(accent),
    panel: bgRgb(panel), header: bgRgb(header), text: fgRgb(text), muted: fgRgb(muted),
    link: fgRgb(accent) + "\x1b[4m", linkOn: button,
    chip: bgRgb(chip) + fgRgb(text), chipOn: button + "\x1b[1m", chipOff: bgRgb(mixRgb(base, text, dark ? 0.13 : 0.08)) + fgRgb(mixRgb(base, text, 0.42)),
    button, backdrop: fgRgb(mixRgb(base, text, dark ? 0.3 : 0.35)), error: fgRgb(error), types,
  };
}

export function memoryPalette(spec?: ThemeSpec): MemoryPalette {
  if (!spec) return DEFAULT_MEMORY_PALETTE;
  const color = (token: ThemeToken, fallback: Rgb): Rgb => colorRgb(spec, spec.colors[token]) ?? fallback;
  const dark = spec.mode === "dark";
  const base = color("background", dark ? [19, 27, 36] : [245, 244, 238]);
  const text = color("text", dark ? [232, 235, 239] : [28, 32, 36]);
  const selectedBg = color("selectedBg", text);
  const selectedText = color("selectedText", base);
  const accent = [base, text, selectedBg, selectedText].every(isMonochrome) ? text : color("accent", text);
  return memoryPaletteFrom(base, text, color("muted", mixRgb(base, text, 0.6)), accent, selectedBg,
    selectedText, color("error", [255, 128, 128]), spec.mode);
}
