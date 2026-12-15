import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Transform {
  readonly tx: number;
  readonly ty: number;
  readonly sx: number;
  readonly sy: number;
}

interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface LogoRenderOptions {
  readonly columns?: number;
  readonly rows?: number;
  readonly samples?: number;
  readonly ansi?: boolean;
}

const DEFAULT_LOGO: Required<LogoRenderOptions> = {
  columns: 28,
  rows: 14,
  samples: 4,
  ansi: true,
};

const cachedLogos = new Map<string, readonly string[]>();

export function renderGobidGroupTerminalLogo(options: LogoRenderOptions = {}): readonly string[] {
  const cfg = { ...DEFAULT_LOGO, ...options };
  const key = `${cfg.columns}:${cfg.rows}:${cfg.samples}:${cfg.ansi ? 1 : 0}`;
  const cached = cachedLogos.get(key);
  if (cached) return cached;
  const rendered = renderBlockLogo(readGobidGroupTerminalSvg(), cfg);
  cachedLogos.set(key, rendered);
  return rendered;
}

export function renderBlockLogo(svg: string, options: LogoRenderOptions = {}): readonly string[] {
  const paths = extractPaths(svg);
  const transform = extractTransform(svg);
  const groups = paths.map((path) => parsePath(path, transform));
  const polygons = groups.flat();
  const box = extractViewBox(svg) ?? bounds(polygons);
  if (!box) return [];
  return renderPolygons(groups, box, {
    columns: options.columns ?? 28,
    rows: options.rows ?? 14,
    samples: options.samples ?? 4,
    ansi: options.ansi ?? false,
  });
}

function readGobidGroupTerminalSvg(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "..", "..", "gobidgroup-terminal", "assets", "logo.svg"),
    join(process.cwd(), "..", "gobidgroup-terminal", "assets", "logo.svg"),
    join(process.cwd(), "gobidgroup-terminal", "assets", "logo.svg"),
  ];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) return "";
  return readFileSync(path, "utf8");
}

function extractPaths(svg: string): readonly string[] {
  return [...svg.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)]
    .map((match) => match[1]?.replace(/\s+/g, " ").trim() ?? "")
    .filter(Boolean);
}

function extractTransform(svg: string): Transform {
  const groups = [...svg.matchAll(/<g\b[^>]*\btransform="([^"]+)"/g)].map((match) => match[1] ?? "");
  return groups.reduce<Transform>((outer, raw) => {
    const translate = /translate\(([-+0-9.eE]+)[,\s]+([-+0-9.eE]+)\)/.exec(raw);
    const scale = /scale\(([-+0-9.eE]+)(?:[,\s]+([-+0-9.eE]+))?\)/.exec(raw);
    const inner: Transform = {
      tx: Number(translate?.[1] ?? 0),
      ty: Number(translate?.[2] ?? 0),
      sx: Number(scale?.[1] ?? 1),
      sy: Number(scale?.[2] ?? scale?.[1] ?? 1),
    };
    return {
      tx: outer.tx + outer.sx * inner.tx,
      ty: outer.ty + outer.sy * inner.ty,
      sx: outer.sx * inner.sx,
      sy: outer.sy * inner.sy,
    };
  }, { tx: 0, ty: 0, sx: 1, sy: 1 });
}

function extractViewBox(svg: string): Bounds | null {
  const match = /\bviewBox="([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)"/.exec(svg);
  if (!match) return null;
  const minX = Number(match[1]);
  const minY = Number(match[2]);
  const width = Number(match[3]);
  const height = Number(match[4]);
  if (![minX, minY, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { minX, minY, maxX: minX + width, maxY: minY + height };
}

function parsePath(path: string, transform: Transform): readonly (readonly Point[])[] {
  const tokens = path.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/g) ?? [];
  const polygons: Point[][] = [];
  let polygon: Point[] = [];
  let index = 0;
  let command = "";
  let current: Point = { x: 0, y: 0 };
  let start: Point = current;

  const add = (point: Point) => {
    polygon.push(applyTransform(point, transform));
  };
  const close = () => {
    if (polygon.length > 0) polygons.push(polygon);
    polygon = [];
  };
  const nextNumber = (): number => {
    const token = tokens[index];
    if (token === undefined || isCommand(token)) throw new Error(`path SVG non valido vicino a ${index}`);
    index += 1;
    return Number(token);
  };

  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) break;
    if (isCommand(token)) {
      command = token;
      index += 1;
    }

    switch (command) {
      case "M":
      case "m": {
        const relative = command === "m";
        current = point(nextNumber(), nextNumber(), relative ? current : undefined);
        start = current;
        add(current);
        command = relative ? "l" : "L";
        break;
      }
      case "L":
      case "l": {
        const relative = command === "l";
        while (hasNumber(tokens, index)) {
          current = point(nextNumber(), nextNumber(), relative ? current : undefined);
          add(current);
        }
        break;
      }
      case "C":
      case "c": {
        const relative = command === "c";
        while (hasNumber(tokens, index)) {
          const p0 = current;
          const p1 = point(nextNumber(), nextNumber(), relative ? current : undefined);
          const p2 = point(nextNumber(), nextNumber(), relative ? current : undefined);
          const p3 = point(nextNumber(), nextNumber(), relative ? current : undefined);
          for (let step = 1; step <= 24; step += 1) {
            add(cubic(p0, p1, p2, p3, step / 24));
          }
          current = p3;
        }
        break;
      }
      case "Z":
      case "z":
        current = start;
        close();
        break;
      default:
        throw new Error(`comando SVG non supportato: ${command}`);
    }
  }
  close();
  return polygons;
}

function isCommand(token: string): boolean {
  return /^[a-zA-Z]$/.test(token);
}

function hasNumber(tokens: readonly string[], index: number): boolean {
  const token = tokens[index];
  return token !== undefined && !isCommand(token);
}

function point(x: number, y: number, relativeTo?: Point): Point {
  return relativeTo ? { x: relativeTo.x + x, y: relativeTo.y + y } : { x, y };
}

function applyTransform(point: Point, transform: Transform): Point {
  return {
    x: transform.tx + point.x * transform.sx,
    y: transform.ty + point.y * transform.sy,
  };
}

function cubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const mt = 1 - t;
  return {
    x: mt ** 3 * p0.x + 3 * mt ** 2 * t * p1.x + 3 * mt * t ** 2 * p2.x + t ** 3 * p3.x,
    y: mt ** 3 * p0.y + 3 * mt ** 2 * t * p1.y + 3 * mt * t ** 2 * p2.y + t ** 3 * p3.y,
  };
}

function bounds(polygons: readonly (readonly Point[])[]): Bounds | null {
  const first = polygons[0]?.[0];
  if (!first) return null;
  return polygons.reduce<Bounds>((box, polygon) => {
    return polygon.reduce<Bounds>((acc, p) => ({
      minX: Math.min(acc.minX, p.x),
      minY: Math.min(acc.minY, p.y),
      maxX: Math.max(acc.maxX, p.x),
      maxY: Math.max(acc.maxY, p.y),
    }), box);
  }, { minX: first.x, minY: first.y, maxX: first.x, maxY: first.y });
}

function renderPolygons(
  groups: readonly (readonly (readonly Point[])[])[],
  box: Bounds,
  options: Required<LogoRenderOptions>,
): readonly string[] {
  const minX = box.minX;
  const maxX = box.maxX;
  const minY = box.minY;
  const maxY = box.maxY;
  const lines: string[] = [];

  for (let row = 0; row < options.rows; row += 1) {
    const cells: string[] = [];
    let lastActive = -1;
    for (let col = 0; col < options.columns; col += 1) {
      const x0 = minX + (col / options.columns) * (maxX - minX);
      const x1 = minX + ((col + 1) / options.columns) * (maxX - minX);
      const y0 = minY + (row / options.rows) * (maxY - minY);
      const yMid = minY + ((row + 0.5) / options.rows) * (maxY - minY);
      const y1 = minY + ((row + 1) / options.rows) * (maxY - minY);
      const top = coverage(groups, x0, x1, y0, yMid, options.samples);
      const bottom = coverage(groups, x0, x1, yMid, y1, options.samples);
      const cell = block(top, bottom, options.ansi);
      cells.push(cell.text);
      if (cell.active) lastActive = col;
    }
    lines.push(cells.slice(0, lastActive + 1).join(""));
  }

  return trimEmpty(lines);
}

function coverage(
  groups: readonly (readonly (readonly Point[])[])[],
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  samples: number,
): number {
  let hits = 0;
  const total = samples * samples;
  for (let y = 0; y < samples; y += 1) {
    for (let x = 0; x < samples; x += 1) {
      const px = x0 + ((x + 0.5) / samples) * (x1 - x0);
      const py = y0 + ((y + 0.5) / samples) * (y1 - y0);
      if (insideAny(groups, px, py)) hits += 1;
    }
  }
  return hits / total;
}

function block(topCoverage: number, bottomCoverage: number, ansi: boolean): { readonly text: string; readonly active: boolean } {
  const top = shade(topCoverage);
  const bottom = shade(bottomCoverage);
  if (top === 0 && bottom === 0) return { text: " ", active: false };
  if (!ansi) return { text: plainBlock(top, bottom), active: true };
  if (top > 0 && bottom > 0) {
    return {
      text: `\x1b[38;2;${top};${top};${top};48;2;${bottom};${bottom};${bottom}m▀\x1b[0m`,
      active: true,
    };
  }
  if (top > 0) return { text: `${grayFg(top)}▀\x1b[0m`, active: true };
  return { text: `${grayFg(bottom)}▄\x1b[0m`, active: true };
}

function plainBlock(top: number, bottom: number): string {
  if (top > 0 && bottom > 0) return "█";
  if (top > 0) return "▀";
  return "▄";
}

function shade(coverageValue: number): number {
  if (coverageValue < 0.18) return 0;
  if (coverageValue < 0.35) return 96;
  if (coverageValue < 0.58) return 160;
  if (coverageValue < 0.82) return 220;
  return 255;
}

function grayFg(value: number): string {
  return `\x1b[38;2;${value};${value};${value}m`;
}

function insideAny(groups: readonly (readonly (readonly Point[])[])[], x: number, y: number): boolean {
  return groups.some(group => group.reduce((total, polygon) => total + (outsideBox(polygon, x, y) ? 0 : winding(polygon, x, y)), 0) !== 0);
}

const polygonBoxes = new WeakMap<readonly Point[], Bounds>();
function outsideBox(polygon: readonly Point[], x: number, y: number): boolean {
  let box = polygonBoxes.get(polygon);
  if (!box) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of polygon) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
    box = { minX, minY, maxX, maxY };
    polygonBoxes.set(polygon, box);
  }
  return x < box.minX || x > box.maxX || y < box.minY || y > box.maxY;
}

function winding(polygon: readonly Point[], x: number, y: number): number {
  let count = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
    const side = (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y);
    if (a.y <= y && b.y > y && side > 0) count++;
    else if (a.y > y && b.y <= y && side < 0) count--;
  }
  return count;
}

function trimEmpty(lines: readonly string[]): readonly string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start]?.trim()) start += 1;
  while (end > start && !lines[end - 1]?.trim()) end -= 1;
  return lines.slice(start, end);
}
