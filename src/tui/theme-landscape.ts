import { DEFAULT_PALETTE, luminance, type LandscapePalette } from "./pet-landscape.js";
import { mixRgb, type Rgb } from "./rgb.js";
import { colorRgb, type ThemeSpec, type ThemeToken } from "./theme.js";

const WHITE: Rgb = [255, 255, 255];
const LIGHT_SKY_FLOOR = 0.5;
const DARK_SKY_CEILING = 0.06;
const DARK_HILL_CEILING = 0.14;
const DARK_PINE_CEILING = 0.3;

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
  readonly light: boolean;
}

export function themeColors(spec: ThemeSpec): ThemeColors {
  const light = spec.mode === "light";
  const color = (token: ThemeToken, fallback: Rgb): Rgb => colorRgb(spec, spec.colors[token]) ?? fallback;
  const background = color("background", light ? [245, 244, 238] : [19, 27, 36]);
  const text = color("text", light ? [28, 32, 36] : [232, 235, 239]);
  return { background, panel: color("rowBg", background), text, accent: color("accent", text), light };
}

function daySky({ background, text, accent }: ThemeColors): LandscapePalette {
  const sky = (amount: number): Rgb => towards(background, accent, amount, color => luminance(color) >= LIGHT_SKY_FLOOR);
  const top = sky(0.42), mid = sky(0.3), low = sky(0.5);
  return {
    skyTop: top, skyMid: mid, skyLow: low,
    mountain: mixRgb(mid, WHITE, 0.45), snow: mixRgb(background, WHITE, 0.8),
    hill: towards(background, accent, 0.7, color => luminance(color) >= 0.3),
    cloud: mixRgb(background, WHITE, 0.6), cloudShade: mixRgb(mid, WHITE, 0.3),
    muted: mixRgb(text, accent, 0.3), dark: mixRgb(text, background, 0.3),
    ink: text, sprite: mixRgb(text, accent, 0.25), star: text,
  };
}

function nightSky({ background, panel, text, accent }: ThemeColors): LandscapePalette {
  const under = (ceiling: number) => (color: Rgb): boolean => luminance(color) <= ceiling;
  return {
    skyTop: towards(background, accent, 0.05, under(DARK_SKY_CEILING)),
    skyMid: towards(background, accent, 0.09, under(DARK_SKY_CEILING)),
    skyLow: towards(panel, accent, 0.14, under(DARK_SKY_CEILING)),
    mountain: mixRgb(panel, text, 0.12), snow: mixRgb(panel, text, 0.32),
    hill: towards(background, accent, 0.32, under(DARK_HILL_CEILING)),
    cloud: mixRgb(panel, text, 0.1), cloudShade: mixRgb(panel, text, 0.05),
    muted: mixRgb(text, background, 0.35), dark: mixRgb(text, background, 0.5),
    ink: text, sprite: towards(background, accent, 0.55, under(DARK_PINE_CEILING)), star: mixRgb(background, text, 0.9),
  };
}

export function themeLandscapePalette(spec?: ThemeSpec | null): LandscapePalette {
  if (!spec) return DEFAULT_PALETTE;
  const colors = themeColors(spec);
  return colors.light ? daySky(colors) : nightSky(colors);
}
