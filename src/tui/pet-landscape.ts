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

function sky(y: number, height: number): Rgb {
  const t = height <= 1 ? 0 : y / (height - 1);
  return t < 0.6 ? mixRgb(SKY_TOP, SKY_MID, t / 0.6) : mixRgb(SKY_MID, SKY_LOW, (t - 0.6) / 0.4);
}

function landscape(x: number, y: number, height: number): Rgb {
  const ground = height - 1;
  if (y >= ground) return INK;
  if (y >= ground - hill(x)) return HILL;
  const peak = mountain(x), top = ground - peak;
  if (y >= top) return peak >= 7 && y < top + 1 ? SNOW : MOUNTAIN;
  return sky(y, height);
}

export type FreeCell = (x: number, y: number) => boolean;

function drawSprite(canvas: Rgb[][], sprite: readonly string[], left: number, top: number, free?: FreeCell, alpha = 1, whole = false): void {
  if (whole && free && sprite.some((row, dy) => [...row].some((cell, dx) => cell !== "." && !free(left + dx, top + dy)))) return;
  sprite.forEach((row, dy) => [...row].forEach((cell, dx) => {
    const line = canvas[top + dy], x = left + dx;
    if (cell === "." || !line || x < 0 || x >= line.length || free && !free(x, top + dy)) return;
    const color = cell === "o" ? EYE : cell === "g" ? CLOUD : cell === "m" ? CLOUD_SHADE : INK;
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

function decorate(canvas: Rgb[][], width: number, height: number, tick: number, free?: FreeCell, whole = false, bird = true): void {
  const skyBottom = height - 14;
  const stars = Math.max(1, Math.round(width * skyBottom / STAR_AREA));
  for (let i = 0; i < stars; i++) {
    drawSprite(canvas, STAR, Math.floor(noise(i, 1) * (width - STAR.length)), Math.floor(noise(i, 2) * Math.max(1, skyBottom - STAR.length)), free, starGlow(tick, i), whole);
  }
  const clouds = Math.max(1, Math.floor(width / 70));
  for (let i = 0; i < clouds; i++) {
    const span = width + CLOUD_SHAPE[0]!.length;
    const x = wrapIndex(noise(i, 3) * span + tick / 5, span) - CLOUD_SHAPE[0]!.length;
    drawSprite(canvas, CLOUD_SHAPE, x, Math.floor(noise(i, 4) * Math.max(1, skyBottom - CLOUD_SHAPE.length)), free, 1, whole);
  }
  if (!bird) return;
  const pose = BIRD[Math.floor(tick / 2) % 2]!;
  const span = width + spriteWidth(BIRD) * 2;
  drawSprite(canvas, pose, wrapIndex(tick * 0.7, span) - spriteWidth(BIRD), Math.floor(skyBottom * 0.22) + (Math.floor(tick / 6) % 2), free, 1, whole);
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

const ICONS: readonly (readonly string[])[] = [
  ["..#..", ".###.", "#####", ".###.", "..#.."],
  [".#.#.", "#####", "#####", ".###.", "..#.."],
  [".###", "##..", "#...", "##..", ".###"],
  ["..##", ".##.", "####", ".##.", "##.."],
  ["#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  [".###.", "#...#", "#...#", "#...#", ".###."],
  ["..#..", "..#..", "#####", "..#..", "..#.."],
];
const ICON_CELL_W = 11;
const ICON_CELL_H = 9;
const ICON_SHARE = 0.5;
const ICON_ALPHA = 0.32;

function scatterIcons(canvas: Rgb[][], width: number, height: number, free?: FreeCell): void {
  const bottom = height - 14;
  const quiet = Array.from({ length: height }, (_, y) => !free || Array.from({ length: width }, (_, x) => x).every(x => free(x, y)));
  for (let gy = 0; gy * ICON_CELL_H < bottom; gy++) for (let gx = 0; gx * ICON_CELL_W < width; gx++) {
    if (noise(gx + 31, gy + 17) > ICON_SHARE) continue;
    const icon = ICONS[Math.floor(noise(gx + 7, gy + 3) * ICONS.length) % ICONS.length]!;
    const x = gx * ICON_CELL_W + Math.floor(noise(gx, gy + 11) * (ICON_CELL_W - icon[0]!.length));
    const y = gy * ICON_CELL_H + Math.floor(noise(gx + 5, gy) * (ICON_CELL_H - icon.length));
    if (x + icon[0]!.length > width || y + icon.length > bottom) continue;
    if (!quiet.slice(Math.max(0, y - 1), y + icon.length + 1).every(Boolean)) continue;
    drawSprite(canvas, icon, x, y, free, ICON_ALPHA, true);
  }
}

/** Still landscape for side panels: sky, clouds, stars, icons and pines; no animals. */
export function panelPixels(width: number, height: number, free?: FreeCell): readonly (readonly Rgb[])[] {
  const w = Math.max(1, Math.floor(width)), h = Math.max(STRIP_PIXELS, Math.floor(height));
  const ground = h - 1;
  const canvas = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => landscape(x, y, h)));
  if (h >= DECORATED_PIXELS) {
    decorate(canvas, w, h, 0, free, true, false);
    scatterIcons(canvas, w, h, free);
  }
  for (let base = 0; base < w; base += PINE_SPAN) for (const at of PINES) {
    const x = base + at;
    if (x + 2 < w) drawSprite(canvas, PINE, x, ground - hill(x + 1) - PINE.length + 1, free);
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
