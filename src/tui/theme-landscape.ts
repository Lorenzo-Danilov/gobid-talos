import { DEFAULT_PALETTE, luminance, type LandscapePalette } from "./pet-landscape.js";
import { mixRgb, type Rgb } from "./rgb.js";
import { colorRgb, type ThemeSpec, type ThemeToken } from "./theme.js";

const WHITE: Rgb = [255, 255, 255];
const LIGHT_SKY_FLOOR = 0.5;
const DARK_SKY_CEILING = 0.06;
const DARK_HILL_CEILING = 0.14;
const DARK_PINE_CEILING = 0.3;
const GRAY_SPREAD = 4;

function towards(base: Rgb, target: Rgb, amount: number, fits: (color: Rgb) => boolean): Rgb {
  for (let step = amount; step > 0.01; step *= 0.8) {
    const color = mixRgb(base, target, step);
    if (fits(color)) return color;
  }
  return base;
}

export interface ThemeColors {
  readonly background: Rgb;
  readonly panel: Rgb;
  readonly text: Rgb;
  readonly accent: Rgb;
  readonly tint: Rgb;
  readonly neutral: boolean;
  readonly light: boolean;
}

const isGray = (color: Rgb): boolean => Math.max(...color) - Math.min(...color) <= GRAY_SPREAD;

export function themeColors(spec: ThemeSpec): ThemeColors {
  const light = spec.mode === "light";
  const color = (token: ThemeToken, fallback: Rgb): Rgb => colorRgb(spec, spec.colors[token]) ?? fallback;
  const background = color("background", light ? [245, 244, 238] : [19, 27, 36]);
  const text = color("text", light ? [28, 32, 36] : [232, 235, 239]);
  const panel = color("rowBg", background), accent = color("accent", text);
  const neutral = !light && isGray(background) && isGray(panel);
  return { background, panel, text, accent, tint: neutral ? text : accent, neutral, light };
}

function daySky({ background, text, accent }: ThemeColors, highlight: Rgb | null): LandscapePalette {
  const sky = (amount: number): Rgb => towards(background, accent, amount, color => luminance(color) >= LIGHT_SKY_FLOOR);
  const bright = highlight && luminance(highlight) >= LIGHT_SKY_FLOOR ? highlight : null;
  const top = bright ?? sky(0.42), mid = bright ? mixRgb(bright, WHITE, 0.22) : sky(0.3), low = bright ? mixRgb(bright, WHITE, 0.08) : sky(0.5);
  if (bright) return {
    skyTop: top, skyMid: mid, skyLow: low,
    mountain: mixRgb(bright, WHITE, 0.5), snow: mixRgb(bright, WHITE, 0.85),
    hill: towards(bright, accent, 0.25, color => luminance(color) >= 0.3), ground: towards(bright, accent, 0.45, color => luminance(color) >= 0.3),
    cloud: mixRgb(bright, WHITE, 0.72), cloudShade: mixRgb(bright, WHITE, 0.45),
    muted: mixRgb(text, accent, 0.45), dark: mixRgb(text, accent, 0.7),
    ink: text, sprite: accent, star: accent,
  };
  return {
    skyTop: top, skyMid: mid, skyLow: low,
    mountain: mixRgb(mid, WHITE, 0.45), snow: mixRgb(background, WHITE, 0.8),
    hill: towards(background, accent, 0.7, color => luminance(color) >= 0.3),
    cloud: mixRgb(background, WHITE, 0.6), cloudShade: mixRgb(mid, WHITE, 0.3),
    muted: mixRgb(text, accent, 0.3), dark: mixRgb(text, background, 0.3),
    ink: text, sprite: mixRgb(text, accent, 0.25), star: text,
  };
}

function nightSky({ background, panel, text, tint }: ThemeColors): LandscapePalette {
  const under = (ceiling: number) => (color: Rgb): boolean => luminance(color) <= ceiling;
  return {
    skyTop: towards(background, tint, 0.05, under(DARK_SKY_CEILING)),
    skyMid: towards(background, tint, 0.09, under(DARK_SKY_CEILING)),
    skyLow: towards(panel, tint, 0.14, under(DARK_SKY_CEILING)),
    mountain: mixRgb(panel, text, 0.12), snow: mixRgb(panel, text, 0.32),
    hill: towards(background, tint, 0.32, under(DARK_HILL_CEILING)),
    cloud: mixRgb(panel, text, 0.1), cloudShade: mixRgb(panel, text, 0.05),
    muted: mixRgb(text, background, 0.35), dark: mixRgb(text, background, 0.5),
    ink: text, sprite: towards(background, tint, 0.55, under(DARK_PINE_CEILING)), star: mixRgb(background, text, 0.9),
  };
}

export function themeLandscapePalette(spec?: ThemeSpec | null): LandscapePalette {
  if (!spec) return DEFAULT_PALETTE;
  const colors = themeColors(spec);
  return colors.light ? daySky(colors, colorRgb(spec, spec.colors.selectedBg)) : nightSky(colors);
}

export function welcomePalette(spec?: ThemeSpec | null): LandscapePalette {
  const colors = spec ? themeColors(spec) : undefined;
  if (colors?.neutral) return { ...nightSky(colors), star: colors.accent, pet: mixRgb(colors.background, colors.text, 0.78), ground: mixRgb(colors.background, colors.text, 0.5) };
  return spec?.mode === "light" ? { ...DEFAULT_PALETTE, ground: mixRgb(DEFAULT_PALETTE.hill, DEFAULT_PALETTE.dark, 0.35) } : DEFAULT_PALETTE;
}
