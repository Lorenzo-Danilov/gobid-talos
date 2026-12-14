import { colorRgb, type ThemeSpec, type ThemeToken } from "./theme.js";

type Rgb = readonly [number, number, number];

const HUES: Readonly<Record<string, Rgb>> = {
  messages: [92, 150, 235], tools: [235, 120, 64], mcp: [40, 180, 150], archived: [120, 110, 170],
};

const mix = (a: Rgb, b: Rgb, amount: number): Rgb => [0, 1, 2].map(i => Math.round(a[i]! + (b[i]! - a[i]!) * amount)) as unknown as Rgb;
const fg = (c: Rgb): string => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m`;

export type ContextInks = Readonly<Record<string, string>>;

export function contextInks(spec?: ThemeSpec): ContextInks {
  const dark = spec?.mode !== "light";
  const color = (token: ThemeToken, fallback: Rgb): Rgb => (spec ? colorRgb(spec, spec.colors[token]) : null) ?? fallback;
  const base = color("background", dark ? [19, 27, 36] : [245, 244, 238]);
  const text = color("text", dark ? [232, 235, 239] : [28, 32, 36]);
  const inks: Record<string, string> = Object.fromEntries(Object.entries(HUES).map(([key, hue]) => [key, fg(mix(hue, text, dark ? 0.12 : 0.38))]));
  return { ...inks, system: fg(mix(base, text, 0.62)), buffer: fg(mix(base, text, 0.4)) };
}

export function paintContext(inks: ContextInks, key: string, text: string): string {
  return `${inks[key] ?? inks["system"]!}${text}\x1b[39m`;
}
