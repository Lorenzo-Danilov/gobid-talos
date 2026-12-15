import { colorRgb, type ThemeSpec, type ThemeToken } from "./theme.js";
import { fgRgb, mixRgb } from "./rgb.js";

type Rgb = readonly [number, number, number];

const HUES: Readonly<Record<string, Rgb>> = {
  messages: [92, 150, 235], tools: [235, 120, 64], mcp: [40, 180, 150], archived: [120, 110, 170],
};

export type ContextInks = Readonly<Record<string, string>>;

export function contextInks(spec?: ThemeSpec): ContextInks {
  const dark = spec?.mode !== "light";
  const color = (token: ThemeToken, fallback: Rgb): Rgb => (spec ? colorRgb(spec, spec.colors[token]) : null) ?? fallback;
  const base = color("background", dark ? [19, 27, 36] : [245, 244, 238]);
  const text = color("text", dark ? [232, 235, 239] : [28, 32, 36]);
  const inks: Record<string, string> = Object.fromEntries(Object.entries(HUES).map(([key, hue]) => [key, fgRgb(mixRgb(hue, text, dark ? 0.12 : 0.38))]));
  return { ...inks, system: fgRgb(mixRgb(base, text, 0.62)), buffer: fgRgb(mixRgb(base, text, 0.4)) };
}

export function paintContext(inks: ContextInks, key: string, text: string): string {
  return `${inks[key] ?? inks["system"]!}${text}\x1b[39m`;
}
