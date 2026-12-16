import { fgRgb, mixRgb, type Rgb } from "./rgb.js";

const TOKEN = /\x1b\][\s\S]*?(?:\x07|\x1b\\)|\x1b\[[0-9;:?]*[ -/]*[@-~]|\x1b[@-_]?|[^\x1b]+/g;
const SGR = /^\x1b\[([0-9;:]*)m$/;
const RGB_FACE = /38;2;(\d+);(\d+);(\d+)m/;
const FADE = 0.62;
const BLACK: Rgb = [0, 0, 0];
const GREY: Rgb = [110, 116, 124];

const bgRgb = (c: Rgb): string => `\x1b[48;2;${c[0]};${c[1]};${c[2]}m`;
const clampRgb = (values: readonly string[]): Rgb | null => {
  const rgb = values.map(Number);
  return rgb.length === 3 && rgb.every(v => Number.isInteger(v) && v >= 0 && v <= 255) ? rgb as unknown as Rgb : null;
};

interface Cell { readonly fg: Rgb | null; readonly bg: Rgb | null }

function nextCell(cell: Cell, params: string): Cell {
  const list = params.split(/[;:]/);
  let { fg, bg } = cell;
  for (let i = 0; i < list.length; i++) {
    const code = list[i] === "" ? 0 : Number(list[i]);
    if (code === 0) { fg = null; bg = null; continue; }
    if (code === 38 || code === 48) {
      const truecolor = list[i + 1] === "2", size = truecolor ? 5 : list[i + 1] === "5" ? 3 : 1;
      const rgb = truecolor ? clampRgb(list.slice(i + 2, i + 5)) : null;
      if (code === 38) fg = rgb; else bg = rgb;
      i += size - 1;
      continue;
    }
    if (code === 39 || code >= 30 && code <= 37 || code >= 90 && code <= 97) fg = null;
    else if (code === 49 || code >= 40 && code <= 47 || code >= 100 && code <= 107) bg = null;
  }
  return { fg, bg };
}

function dominantBackground(rows: readonly string[]): Rgb {
  const counts = new Map<string, number>();
  for (const row of rows) for (const match of row.matchAll(/48;2;(\d+);(\d+);(\d+)m/g)) {
    const key = match.slice(1, 4).join(";");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = "", most = 0;
  for (const [key, count] of counts) if (count > most) { best = key; most = count; }
  return best ? clampRgb(best.split(";")) ?? BLACK : BLACK;
}

function dimRow(row: string, base: Rgb, ink: Rgb): string {
  let cell: Cell = { fg: null, bg: null }, out = "", painted = "";
  for (const match of row.matchAll(TOKEN)) {
    const token = match[0];
    if (token.startsWith("\x1b")) {
      const sgr = SGR.exec(token);
      if (sgr) cell = nextCell(cell, sgr[1]!);
      continue;
    }
    const text = token.replace(/[\x00-\x1f\x7f-\x9f]/g, "").replace(/\t/g, "    ");
    if (!text) continue;
    const face = fgRgb(cell.fg ? mixRgb(cell.fg, base, FADE) : ink) + (cell.bg ? bgRgb(mixRgb(cell.bg, base, FADE)) : "");
    if (face !== painted) { out += "\x1b[0m" + face; painted = face; }
    out += text;
  }
  return out + "\x1b[0m";
}

let cached: { readonly source: readonly string[]; readonly face: string; readonly rows: readonly string[] } | null = null;

export function dimBackdropRows(rows: readonly string[], face: string): readonly string[] {
  if (cached && cached.source === rows && cached.face === face) return cached.rows;
  const base = dominantBackground(rows);
  const ink = clampRgb(RGB_FACE.exec(face)?.slice(1, 4) ?? []) ?? GREY;
  const dimmed = Object.freeze(rows.map(row => dimRow(row, base, ink)));
  cached = { source: rows, face, rows: dimmed };
  return dimmed;
}
