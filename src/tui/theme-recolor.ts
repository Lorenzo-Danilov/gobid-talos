import { DEFAULT_UI } from "../core/config.js";
import { makeTheme, type TuiTheme } from "./branding.js";
import { buttonPalette, chatButtonPalette } from "./link-button.js";
import { fgRgb, mixRgb, type Rgb } from "./rgb.js";
import { themeColors, type ThemeColors } from "./theme-landscape.js";
import { tokenAnsi, type ThemeSpec, type ThemeToken } from "./theme.js";

export type Recolor = (text: string, keepNew?: boolean) => string;

const CODE = /\x1b\[([34]8);(2;\d+;\d+;\d+|5;\d+)m/g;
const RUN = /(?:\x1b\[(?!0?m)[\d;]*m)+/g;
const FILES = ["a.ts", "a.js", "a.py", "a.json", "a.md"];
const CODE_KINDS = ["keyword", "comment", "string", "number", "function", "type", "operator", "punctuation"] as const;
const NEAR = 10;
const READABLE = 3;

function painted(theme: TuiTheme, spec: ThemeSpec): ReadonlyMap<string, string> {
  const out = new Map<string, string>(), chat = theme.chat;
  const add = (key: string, value: unknown): void => { if (typeof value === "string") out.set(key, value); };
  if (chat) {
    add("inlineCode", chat.inlineCode("x")); add("codeHeader", chat.codeHeader("x")); add("quoteBar", chat.quoteBar());
    add("thoughtTitle", chat.thoughtTitle("x")); add("thought", chat.thought("x")); add("thoughtBar", chat.thoughtBar("x"));
  }
  for (const kind of ["add", "del"] as const) add("diffMark:" + kind, theme.diff?.mark(kind, "x"));
  add("chatText", theme.chatText("x"));
  for (const kind of CODE_KINDS) add("code:" + kind, theme.codeToken?.(kind, "x"));
  for (const file of FILES) add("file:" + file, theme.fileReference?.("x", file));
  for (const index of [0, 1]) add("stripe:" + index, theme.stripe?.("x", index));
  const special = new Set(["codeToken", "fileReference", "stripe", "effortSegment", "chatText"]);
  for (const [key, value] of Object.entries(theme)) if (typeof value === "function" && !special.has(key)) add(key, (value as (text: string) => string)("x"));
  const inks = (prefix: string, value: unknown): void => {
    if (!value || typeof value !== "object") return;
    for (const [key, ink] of Object.entries(value)) typeof ink === "object" && !Array.isArray(ink) ? inks(prefix + key + ":", ink) : add(prefix + key, ink);
  };
  inks("memory:", theme.memory); inks("context:", theme.contextInks); inks("chatButton:", chatButtonPalette(spec)); inks("button:", buttonPalette(spec));
  for (const token of Object.keys(spec.colors) as ThemeToken[]) {
    add("fg:" + token, tokenAnsi(spec, token)); add("bg:" + token, tokenAnsi(spec, token, true));
  }
  return out;
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map(value => { const x = value / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function blendAmount(color: Rgb, from: Rgb, to: Rgb): number | null {
  const span = to.map((value, i) => value - from[i]!), size = span.reduce((sum, value) => sum + value * value, 0);
  if (!size) return null;
  const amount = Math.max(0, Math.min(1, span.reduce((sum, value, i) => sum + value * (color[i]! - from[i]!), 0) / size));
  return Math.max(...mixRgb(from, to, amount).map((value, i) => Math.abs(value - color[i]!))) <= NEAR ? amount : null;
}

function derived(color: Rgb, background: boolean, before: ThemeColors, after: ThemeColors): Rgb {
  for (const end of ["text", "accent"] as const) {
    const amount = blendAmount(color, before.background, before[end]);
    if (amount !== null) return mixRgb(after.background, after[end], amount);
  }
  if (before.light === after.light) return color;
  if (background) return mixRgb(after.background, color, 0.25);
  for (let amount = 0; amount < 1; amount += 0.1) {
    const ink = mixRgb(color, after.text, amount);
    if (contrastRatio(ink, after.background) >= READABLE) return ink;
  }
  return after.text;
}

export function themeRecolor(from: ThemeSpec, to: ThemeSpec): Recolor {
  const before = themeColors(from), after = themeColors(to);
  const old = painted(makeTheme(DEFAULT_UI, from), from), fresh = painted(makeTheme(DEFAULT_UI, to), to);
  const runs = new Map<string, string>(), codes = new Map<string, string>(), known = new Set<string>();
  for (const value of fresh.values()) for (const code of value.match(CODE) ?? []) known.add(code);
  for (const [key, value] of old) {
    const next = fresh.get(key);
    if (next === undefined) continue;
    const a = value.match(RUN) ?? [], b = next.match(RUN) ?? [];
    if (a.length === b.length) a.forEach((run, index) => { if (!runs.has(run)) runs.set(run, b[index]!); });
    const x = value.match(CODE) ?? [], y = next.match(CODE) ?? [];
    if (x.length === y.length) x.forEach((code, index) => { if (!codes.has(code)) codes.set(code, y[index]!); });
  }
  const convert = (code: string, layer: string, value: string): string => {
    const saved = codes.get(code);
    if (saved !== undefined) return saved;
    if (!value.startsWith("2;")) return code;
    const color = value.split(";").slice(1).map(Number) as unknown as Rgb, background = layer === "48";
    const ink = fgRgb(derived(color, background, before, after));
    const next = background ? ink.replace("[38;", "[48;") : ink;
    codes.set(code, next);
    return next;
  };
  return (text, keepNew = false) => !text.includes("\x1b[") ? text : text.replace(RUN, run => {
    if (!keepNew) { const saved = runs.get(run); if (saved !== undefined) return saved; }
    return run.replace(CODE, (code: string, layer: string, value: string) => keepNew && known.has(code) ? code : convert(code, layer, value));
  });
}

export function followTheme(current: () => TuiTheme): TuiTheme {
  return new Proxy({} as TuiTheme, {
    get: (_target, key) => Reflect.get(current(), key),
    has: (_target, key) => Reflect.has(current(), key),
    ownKeys: () => Reflect.ownKeys(current()),
    getOwnPropertyDescriptor: (_target, key) => {
      const found = Reflect.getOwnPropertyDescriptor(current(), key);
      return found && { ...found, configurable: true };
    },
  });
}
