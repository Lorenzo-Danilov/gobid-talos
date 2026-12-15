import { mixRgb } from "./rgb.js";
export const PET_STRIP_ROWS = 5;
export const PET_TICK_MS = 180;
const STRIP_PIXELS = PET_STRIP_ROWS * 2;
const POSE_TICKS = 3;
const ROBOT_GAP = 6;
const DECORATED_PIXELS = 24;

type Rgb = readonly [number, number, number];
const INK: Rgb = [19, 20, 18];
export const PET_INK: Rgb = INK;
const EYE: Rgb = [216, 255, 47];
const SKY_TOP: Rgb = [216, 255, 47];
const SKY_MID: Rgb = [211, 230, 93];
const SKY_LOW: Rgb = [198, 224, 44];
const MOUNTAIN: Rgb = [233, 243, 166];
const SNOW: Rgb = [248, 251, 226];
const HILL: Rgb = [185, 210, 58];
const CLOUD: Rgb = [238, 247, 180];
const CLOUD_SHADE: Rgb = [228, 239, 148];

/** Colours of the still landscape; the default is the lime of the start screen. */
export interface LandscapePalette {
  readonly skyTop: Rgb;
  readonly skyMid: Rgb;
  readonly skyLow: Rgb;
  readonly mountain: Rgb;
  readonly snow: Rgb;
  readonly hill: Rgb;
  readonly cloud: Rgb;
  readonly cloudShade: Rgb;
  /** Text inks for the column, readable on this sky. */
  readonly muted: Rgb;
  readonly dark: Rgb;
}

export const DEFAULT_PALETTE: LandscapePalette = {
  skyTop: SKY_TOP, skyMid: SKY_MID, skyLow: SKY_LOW, mountain: MOUNTAIN, snow: SNOW, hill: HILL,
  cloud: CLOUD, cloudShade: CLOUD_SHADE, muted: [58, 68, 24], dark: [92, 108, 36],
};

/** Theme lime (#d3e65d): the accent the default palette was drawn for. */
const PALETTE_REF: Rgb = [211, 230, 93];
const SAME_HUE = 15;

function toHsl(c: Rgb): readonly [number, number, number] {
  const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, Math.min(1, s), l];
}

function fromHsl(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map(v => Math.max(0, Math.min(255, Math.round((v + m) * 255)))) as unknown as Rgb;
}

const linear = (v: number): number => { const u = v / 255; return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4; };
const luminance = (c: Rgb): number => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);

/** Same brightness as `c`, with hue turned and saturation scaled: the text keeps its contrast on every theme. */
function tint(c: Rgb, turn: number, strength: number): Rgb {
  const [h, s] = toHsl(c), hue = (h + turn + 360) % 360, sat = Math.min(1, s * strength), want = luminance(c);
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (luminance(fromHsl(hue, sat, mid)) < want) lo = mid; else hi = mid;
  }
  return fromHsl(hue, sat, (lo + hi) / 2);
}

/** Landscape colours for a theme accent. Lime accents and missing accents keep the start screen colours. */
export function landscapePalette(accent?: Rgb | null): LandscapePalette {
  if (!accent || accent.length !== 3 || accent.some(v => !Number.isFinite(v))) return DEFAULT_PALETTE;
  const safe = accent.map(v => Math.max(0, Math.min(255, Math.round(v)))) as unknown as Rgb;
  const [h, s] = toHsl(safe), [h0, s0] = toHsl(PALETTE_REF);
  const turn = ((h - h0 + 540) % 360) - 180;
  if (Math.abs(turn) < SAME_HUE && s >= 0.4) return DEFAULT_PALETTE;
  const strength = Math.min(1.4, s / s0);
  const out = {} as Record<keyof LandscapePalette, Rgb>;
  for (const key of Object.keys(DEFAULT_PALETTE) as (keyof LandscapePalette)[]) out[key] = tint(DEFAULT_PALETTE[key], turn, strength);
  return out;
}

const LUPETTO: readonly (readonly string[])[] = [
  ["..........#.#.", "..........###.", ".........####.", "#........###o#", "##.......####.", ".#########....", "..########....", "..#.#...#.#...", "..#.#...#.#..."],
  ["..........#.#.", "..........###.", ".........####.", "#........###o#", "##.......####.", ".#########....", "..########....", ".#...#.#...#..", ".#...#.#...#.."],
];
const ROBOT: readonly (readonly string[])[] = [
  ["..o..", "..#..", "#####", "#o#o#", "#####", ".###.", ".#.#."],
  ["..o..", "..#..", "#####", "#o#o#", "#####", ".###.", "#...#"],
];
const BIRD: readonly (readonly string[])[] = [
  ["....##......", ".....##.....", "......##.##.", "##..######o#", ".#########..", "..#######..."],
  ["............", "............", ".........##.", "##..######o#", ".#########..", "..#######...", "....###.....", ".....##....."],
];
const STAR = [".#.", "###", ".#."];
const STAR_PERIOD = 64;
const STAR_AREA = 1400;
const CLOUD_SHAPE = [".....gggg.......", "...gggggggg.gg..", ".gggggggggggggg.", "gggggggggggggggg", ".mmmmmmmmmmmmmm."];
const PINE = [".#.", "###", ".#."];
const PINES = [11, 37, 58, 83, 109, 131, 157, 181];
const PINE_SPAN = 200;

const mountain = (x: number): number => Math.round(4.6 + 1.8 * Math.sin(x / 13) + 1.1 * Math.sin(x / 5.3 + 1));
const hill = (x: number): number => Math.round(2.2 + 0.8 * Math.sin(x / 9 + 2) + 0.5 * Math.sin(x / 3.7));
const noise = (x: number, y: number): number => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;

function sky(y: number, height: number, p: LandscapePalette): Rgb {
  const t = height <= 1 ? 0 : y / (height - 1);
  return t < 0.6 ? mixRgb(p.skyTop, p.skyMid, t / 0.6) : mixRgb(p.skyMid, p.skyLow, (t - 0.6) / 0.4);
}

function landscape(x: number, y: number, height: number, p: LandscapePalette = DEFAULT_PALETTE): Rgb {
  const ground = height - 1;
  if (y >= ground) return INK;
  if (y >= ground - hill(x)) return p.hill;
  const peak = mountain(x), top = ground - peak;
  if (y >= top) return peak >= 7 && y < top + 1 ? p.snow : p.mountain;
  return sky(y, height, p);
}

export type FreeCell = (x: number, y: number) => boolean;

function drawSprite(canvas: Rgb[][], sprite: readonly string[], left: number, top: number, free?: FreeCell, alpha = 1, whole = false, p: LandscapePalette = DEFAULT_PALETTE): void {
  if (whole && free && sprite.some((row, dy) => [...row].some((cell, dx) => cell !== "." && !free(left + dx, top + dy)))) return;
  sprite.forEach((row, dy) => [...row].forEach((cell, dx) => {
    const line = canvas[top + dy], x = left + dx;
    if (cell === "." || !line || x < 0 || x >= line.length || free && !free(x, top + dy)) return;
    const color = cell === "o" ? EYE : cell === "g" ? p.cloud : cell === "m" ? p.cloudShade : INK;
    line[x] = alpha >= 1 ? color : mixRgb(line[x]!, color, alpha);
  }));
}

const spriteWidth = (poses: readonly (readonly string[])[]): number => poses[0]![0]!.length;
const wrapIndex = (value: number, span: number): number => ((Math.floor(value) % span) + span) % span;

export function petPositions(width: number, tick: number): { readonly wolf: number; readonly robot: number; readonly pose: number } {
  const lap = Math.max(1, width) + spriteWidth(LUPETTO) + ROBOT_GAP + spriteWidth(ROBOT);
  const wolf = wrapIndex(tick, lap) - spriteWidth(LUPETTO);
  return { wolf, robot: wolf - ROBOT_GAP - spriteWidth(ROBOT), pose: wrapIndex(tick / POSE_TICKS, 2) };
}

export function starGlow(tick: number, index: number): number {
  const phase = (tick + noise(index, 5) * STAR_PERIOD) / STAR_PERIOD;
  return 0.08 + 0.42 * (0.5 - 0.5 * Math.cos(phase * Math.PI * 2));
}

function drawStars(canvas: Rgb[][], width: number, height: number, tick: number, free?: FreeCell, whole = false, p: LandscapePalette = DEFAULT_PALETTE): void {
  const skyBottom = height - 14;
  const stars = Math.max(1, Math.round(width * skyBottom / STAR_AREA));
  for (let i = 0; i < stars; i++) {
    drawSprite(canvas, STAR, Math.floor(noise(i, 1) * (width - STAR.length)), Math.floor(noise(i, 2) * Math.max(1, skyBottom - STAR.length)), free, starGlow(tick, i), whole, p);
  }
}

function decorate(canvas: Rgb[][], width: number, height: number, tick: number, free?: FreeCell, whole = false): void {
  const skyBottom = height - 14;
  drawStars(canvas, width, height, tick, free, whole);
  const clouds = Math.max(1, Math.floor(width / 70));
  for (let i = 0; i < clouds; i++) {
    const span = width + CLOUD_SHAPE[0]!.length;
    const x = wrapIndex(noise(i, 3) * span + tick / 5, span) - CLOUD_SHAPE[0]!.length;
    drawSprite(canvas, CLOUD_SHAPE, x, Math.floor(noise(i, 4) * Math.max(1, skyBottom - CLOUD_SHAPE.length)), free, 1, whole);
  }
  const bird = BIRD[Math.floor(tick / 2) % 2]!;
  const span = width + spriteWidth(BIRD) * 2;
  drawSprite(canvas, bird, wrapIndex(tick * 0.7, span) - spriteWidth(BIRD), Math.floor(skyBottom * 0.22) + (Math.floor(tick / 6) % 2), free, 1, whole);
}

export function petPixels(width: number, tick: number, height = STRIP_PIXELS, free?: FreeCell, wholeSky = false): readonly (readonly Rgb[])[] {
  const w = Math.max(1, Math.floor(width)), h = Math.max(STRIP_PIXELS, Math.floor(height));
  const ground = h - 1;
  const canvas = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => landscape(x, y, h)));
  if (h >= DECORATED_PIXELS) decorate(canvas, w, h, tick, free, wholeSky);
  for (let base = 0; base < w; base += PINE_SPAN) for (const at of PINES) {
    const x = base + at;
    if (x + 2 < w) drawSprite(canvas, PINE, x, ground - hill(x + 1) - PINE.length + 1, free);
  }
  const { wolf, robot, pose } = petPositions(w, tick);
  const wolfSprite = LUPETTO[pose]!, robotSprite = ROBOT[pose]!;
  drawSprite(canvas, robotSprite, robot, ground - robotSprite.length, free);
  drawSprite(canvas, wolfSprite, wolf, ground - wolfSprite.length, free);
  return canvas;
}

const CLOUD_CELL_W = 22;
const CLOUD_CELL_H = 12;
const CLOUD_SHARE = 0.62;

/** Start screen clouds, still, spread over the sky of a side panel where no text sits. */
function scatterClouds(canvas: Rgb[][], width: number, height: number, free: FreeCell | undefined, p: LandscapePalette): void {
  const bottom = height - 14, w = CLOUD_SHAPE[0]!.length, h = CLOUD_SHAPE.length;
  if (width < w || bottom < h) return;
  const cols = Math.max(1, Math.floor(width / CLOUD_CELL_W)), cell = width / cols;
  for (let gy = 0; gy * CLOUD_CELL_H < bottom; gy++) for (let gx = 0; gx < cols; gx++) {
    if (noise(gx + 13, gy + 29) > CLOUD_SHARE) continue;
    const x = Math.floor(gx * cell + noise(gx + 3, gy + 7) * Math.max(0, cell - w + 1));
    const y = gy * CLOUD_CELL_H + Math.floor(noise(gx + 9, gy + 2) * (CLOUD_CELL_H - h));
    if (x + w > width || y + h > bottom) continue;
    drawSprite(canvas, CLOUD_SHAPE, x, y, free, 1, true, p);
  }
}

/** Still landscape for side panels: sky, stars, clouds and pines in the theme palette; no animals. */
export function panelPixels(width: number, height: number, free?: FreeCell, p: LandscapePalette = DEFAULT_PALETTE): readonly (readonly Rgb[])[] {
  const w = Math.max(1, Math.floor(width)), h = Math.max(STRIP_PIXELS, Math.floor(height));
  const ground = h - 1;
  const canvas = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => landscape(x, y, h, p)));
  if (h >= DECORATED_PIXELS) {
    drawStars(canvas, w, h, 0, free, true, p);
    scatterClouds(canvas, w, h, free, p);
  }
  for (let base = 0; base < w; base += PINE_SPAN) for (const at of PINES) {
    const x = base + at;
    if (x + 2 < w) drawSprite(canvas, PINE, x, ground - hill(x + 1) - PINE.length + 1, free, 1, false, p);
  }
  return canvas;
}

export const OPAQUE_SPACE = "\u00a0";

const sameRgb = (a: Rgb, b: Rgb): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

export function renderPixels(pixels: readonly (readonly Rgb[])[], overlay: readonly string[] = []): readonly string[] {
  return Array.from({ length: Math.floor(pixels.length / 2) }, (_, row) => {
    const top = pixels[row * 2]!, bottom = pixels[row * 2 + 1]!, text = [...(overlay[row] ?? "")];
    let out = "", fg: Rgb | undefined, bg: Rgb | undefined;
    for (let x = 0; x < top.length; x++) {
      const char = text[x], upper = top[x]!, lower = bottom[x]!;
      const back = char && char !== " " ? mixRgb(upper, lower, 0.5) : lower;
      if (!bg || !sameRgb(bg, back)) { out += `\x1b[48;2;${back.join(";")}m`; bg = back; }
      if (char && char !== " ") {
        if (!fg || !sameRgb(fg, INK)) { out += `\x1b[38;2;${INK.join(";")}m`; fg = INK; }
        out += char === OPAQUE_SPACE ? " " : char;
        continue;
      }
      if (sameRgb(upper, lower)) { out += " "; continue; }
      if (!fg || !sameRgb(fg, upper)) { out += `\x1b[38;2;${upper.join(";")}m`; fg = upper; }
      out += "▀";
    }
    return out + "\x1b[0m";
  });
}

export function renderPetStrip(width: number, tick: number): readonly string[] {
  return renderPixels(petPixels(width, tick));
}

export function textBands(rows: readonly string[], width: number): FreeCell {
  const spans = rows.map(row => {
    const cells = [...row], first = cells.findIndex(char => char !== " ");
    if (first < 0) return null;
    let last = cells.length - 1;
    while (last > first && cells[last] === " ") last--;
    return [Math.max(0, first - 1), Math.min(width - 1, last + 1)] as const;
  });
  return (x, y) => {
    const span = spans[Math.floor(y / 2)];
    return !span || x < span[0] || x > span[1];
  };
}

export function renderSkyScene(width: number, rows: number, tick: number, overlay: readonly string[] = []): readonly string[] {
  const free = textBands(overlay.map(row => row.replace(/\u00a0/g, "x")), width);
  return renderPixels(petPixels(width, tick, Math.max(PET_STRIP_ROWS, Math.floor(rows)) * 2, free), overlay);
}
