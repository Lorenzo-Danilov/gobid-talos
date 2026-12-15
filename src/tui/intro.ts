import type { PiConfig } from "../core/config.js";
import type { ThemeSpec } from "./theme.js";
import type { StartupMeta } from "./branding.js";
import { frostSilver, renderStartup, renderStartupLines } from "./branding.js";
import { fgRgb } from "./rgb.js";

const RESET = "\x1b[0m";

export interface IntroOptions {
  readonly columns?: number;
  readonly write: (s: string) => void;
  readonly replaceTail?: (lines: readonly string[], count: number) => void;
  readonly animate?: boolean;
  readonly durationMs?: number;
  readonly fps?: number;
  readonly sweeps?: number;
}

interface Cell {
  readonly ch: string;
  readonly base: number;
}

function toCells(line: string): readonly Cell[] {
  const cells: Cell[] = [];
  let i = 0;
  let intensity = 0.62;
  while (i < line.length) {
    if (line[i] === "\x1b" && line[i + 1] === "[") {
      const end = line.indexOf("m", i);
      if (end !== -1) {
        intensity = intensityFromSgr(line.slice(i + 2, end), intensity);
        i = end + 1;
        continue;
      }
    }
    const ch = line[i] ?? " ";
    cells.push({ ch, base: ch === " " ? 0 : intensity });
    i += 1;
  }
  return cells;
}

function intensityFromSgr(body: string, current: number): number {
  const parts = body.split(";").map((p) => Number(p));
  if (body === "" || parts[0] === 0) return 0.62;
  if (parts[0] === 2) return 0.4;
  const idx = parts.indexOf(38);
  if (idx !== -1 && parts[idx + 1] === 2) {
    const r = parts[idx + 2] ?? 200;
    const g = parts[idx + 3] ?? 200;
    const b = parts[idx + 4] ?? 200;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return Math.max(0.25, Math.min(1, lum));
  }
  return current;
}

function paintFrame(grid: readonly (readonly Cell[])[], width: number, phase: number, settle: number): readonly string[] {
  const lines: string[] = [];
  const height = grid.length;
  const denom = width + height * 0.6 || 1;
  for (let y = 0; y < height; y += 1) {
    const row = grid[y] ?? [];
    let out = "";
    let lastEsc = "";
    for (let x = 0; x < row.length; x += 1) {
      const cell = row[x]!;
      if (cell.ch === " " || cell.base <= 0) {
        out += " ";
        lastEsc = "";
        continue;
      }
      const diag = (x + y * 0.6) / denom;
      const d = diag - phase;
      const glow = Math.exp(-(d * d) / 0.012);
      const lift = glow * (0.45 + 0.55 * (1 - settle));
      const t = Math.min(1, cell.base * (0.72 + 0.28 * settle) + lift * (1 - cell.base * 0.4));
      const esc = fgRgb(frostSilver(t));
      out += esc === lastEsc ? cell.ch : esc + cell.ch;
      lastEsc = esc;
    }
    lines.push(out + RESET);
  }
  return lines;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function playIntro(
  config: PiConfig,
  meta: StartupMeta,
  opts: IntroOptions,
  spec?: ThemeSpec,
): Promise<void> {
  const columns = opts.columns ?? 100;
  const lines = renderStartupLines(config, meta, { columns }, spec);
  const grid = lines.map((l) => toCells(l));
  const width = Math.max(1, ...grid.map((row) => row.length));
  const count = lines.length;

  if (opts.animate === false || !opts.replaceTail) {
    opts.write(renderStartup(config, meta, { columns }, spec));
    return;
  }

  const fps = Math.max(12, Math.min(60, opts.fps ?? 28));
  const duration = Math.max(300, opts.durationMs ?? 850);
  const sweeps = Math.max(1, opts.sweeps ?? 2);
  const frameMs = 1000 / fps;
  const totalFrames = Math.max(1, Math.round(duration / frameMs));

  opts.write(paintFrame(grid, width, -0.3, 0).join("\n") + "\n");
  for (let f = 1; f <= totalFrames; f += 1) {
    const p = f / totalFrames;
    const phase = ((p * sweeps) % 1) * 1.4 - 0.2;
    const settle = Math.min(1, Math.max(0, (p - 0.55) / 0.45));
    opts.replaceTail(paintFrame(grid, width, phase, settle), count);
    await pause(frameMs);
  }
  opts.replaceTail([...lines], count);
}
