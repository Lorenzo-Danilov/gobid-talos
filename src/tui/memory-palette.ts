import { colorRgb, type ThemeSpec, type ThemeToken } from "./theme.js";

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
}

const fg = (c: Rgb): string => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m`;
const bg = (c: Rgb): string => `\x1b[48;2;${c[0]};${c[1]};${c[2]}m`;
const mix = (a: Rgb, b: Rgb, amount: number): Rgb => [0, 1, 2].map(i => Math.round(a[i]! + (b[i]! - a[i]!) * amount)) as unknown as Rgb;

const TYPE_HUES: Readonly<Record<string, Rgb>> = {
  project: [92, 150, 235], feedback: [235, 150, 72], user: [86, 196, 124], reference: [170, 130, 235],
};

export const DEFAULT_MEMORY_PALETTE: MemoryPalette = memoryPaletteFrom(
  [19, 27, 36], [232, 235, 239], [140, 150, 164], [254, 196, 66], [219, 227, 237], [18, 32, 42], [255, 128, 128], "dark");

function memoryPaletteFrom(base: Rgb, text: Rgb, muted: Rgb, accent: Rgb, selectedBg: Rgb, selectedText: Rgb, error: Rgb, mode: "dark" | "light"): MemoryPalette {
  const dark = mode === "dark";
  const panel = mix(base, text, dark ? 0.09 : 0.05);
  const header = mix(base, text, dark ? 0.16 : 0.10);
  const chip = mix(base, text, dark ? 0.24 : 0.16);
  const button = bg(selectedBg) + fg(selectedText);
  const types = Object.fromEntries(Object.entries(TYPE_HUES).map(([name, hue]) =>
    [name, bg(mix(header, hue, dark ? 0.32 : 0.22)) + fg(dark ? mix(text, hue, 0.3) : mix(text, hue, 0.55))]));
  return {
    panel: bg(panel), header: bg(header), text: fg(text), muted: fg(muted),
    link: fg(accent) + "\x1b[4m", linkOn: button,
    chip: bg(chip) + fg(text), chipOn: button + "\x1b[1m", chipOff: bg(mix(base, text, dark ? 0.13 : 0.08)) + fg(mix(base, text, 0.42)),
    button, backdrop: fg(mix(base, text, dark ? 0.3 : 0.35)), error: fg(error), types,
  };
}

export function memoryPalette(spec?: ThemeSpec): MemoryPalette {
  if (!spec) return DEFAULT_MEMORY_PALETTE;
  const color = (token: ThemeToken, fallback: Rgb): Rgb => colorRgb(spec, spec.colors[token]) ?? fallback;
  const dark = spec.mode === "dark";
  const base = color("background", dark ? [19, 27, 36] : [245, 244, 238]);
  const text = color("text", dark ? [232, 235, 239] : [28, 32, 36]);
  const monochrome = (c: Rgb): boolean => Math.max(...c) - Math.min(...c) < 24;
  const selectedBg = color("selectedBg", text);
  const accent = monochrome(base) && monochrome(text) && monochrome(selectedBg) ? text : color("accent", text);
  return memoryPaletteFrom(base, text, color("muted", mix(base, text, 0.6)), accent, selectedBg,
    color("selectedText", base), color("error", [255, 128, 128]), spec.mode);
}
