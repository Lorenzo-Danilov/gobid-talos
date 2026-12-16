import { createHash } from "node:crypto";
import { terminalWidth } from "../tui/terminal-text.js";

export interface FrameRun {
  readonly t: string;
  readonly fg?: string;
  readonly bg?: string;
  readonly b?: 1;
  readonly d?: 1;
  readonly i?: 1;
  readonly u?: 1;
  readonly r?: 1;
  readonly h?: string;
}

export interface LiveFrame {
  readonly columns: number;
  readonly rows: number;
  readonly lines: readonly string[];
  readonly cursor?: { readonly row: number; readonly col: number };
  readonly background: string;
  readonly foreground: string;
}

export interface RenderedFrame {
  readonly columns: number;
  readonly background: string;
  readonly foreground: string;
  readonly cursor?: { readonly row: number; readonly col: number };
  readonly lines: readonly (readonly FrameRun[])[];
}

interface Style { fg?: string; bg?: string; b?: 1; d?: 1; i?: 1; u?: 1; r?: 1; h?: string }
interface Cell { readonly ch: string; readonly style: Style }

const BASIC = ["#000000", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5",
  "#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#ffffff"];
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function rgbHex(rgb: readonly number[]): string {
  return "#" + rgb.slice(0, 3).map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("");
}

function xterm256(n: number): string {
  if (n < 16) return BASIC[n]!;
  if (n >= 232) { const v = 8 + (n - 232) * 10; return rgbHex([v, v, v]); }
  const i = n - 16, level = (x: number) => x === 0 ? 0 : 55 + x * 40;
  return rgbHex([level(Math.floor(i / 36)), level(Math.floor(i / 6) % 6), level(i % 6)]);
}

function applySgr(style: Style, params: string): Style {
  const codes = params === "" ? [0] : params.split(";").map(part => Number(part.split(":")[0]) || 0);
  let next: Style = { ...style };
  for (let index = 0; index < codes.length; index++) {
    const code = codes[index]!;
    if (code === 0) next = next.h ? { h: next.h } : {};
    else if (code === 1) next.b = 1;
    else if (code === 2) next.d = 1;
    else if (code === 3) next.i = 1;
    else if (code === 4) next.u = 1;
    else if (code === 7) next.r = 1;
    else if (code === 22) { delete next.b; delete next.d; }
    else if (code === 23) delete next.i;
    else if (code === 24) delete next.u;
    else if (code === 27) delete next.r;
    else if (code === 39) delete next.fg;
    else if (code === 49) delete next.bg;
    else if (code >= 30 && code <= 37) next.fg = BASIC[code - 30];
    else if (code >= 90 && code <= 97) next.fg = BASIC[code - 82];
    else if (code >= 40 && code <= 47) next.bg = BASIC[code - 40];
    else if (code >= 100 && code <= 107) next.bg = BASIC[code - 92];
    else if (code === 38 || code === 48) {
      const key = code === 38 ? "fg" : "bg";
      if (codes[index + 1] === 2) { next[key] = rgbHex(codes.slice(index + 2, index + 5)); index += 4; }
      else if (codes[index + 1] === 5) { next[key] = xterm256(codes[index + 2] ?? 0); index += 2; }
    }
  }
  return next;
}

function styleKey(style: Style): string {
  return `${style.fg ?? ""}|${style.bg ?? ""}|${style.b ?? ""}${style.d ?? ""}${style.i ?? ""}${style.u ?? ""}${style.r ?? ""}|${style.h ?? ""}`;
}

export function frameRuns(line: string): FrameRun[] {
  const cells: (Cell | null | undefined)[] = [];
  let style: Style = {}, col = 0, text = "";
  const put = (chunk: string): void => {
    for (const { segment } of segmenter.segment(chunk)) {
      const width = terminalWidth(segment);
      if (width === 0) {
        const previous = cells[col - 1];
        if (previous) cells[col - 1] = { ch: previous.ch + segment, style: previous.style };
        continue;
      }
      cells[col] = { ch: segment, style };
      if (width > 1) cells[col + 1] = null;
      col += width;
    }
  };
  for (let index = 0; index < line.length;) {
    const char = line[index]!;
    if (char !== "\x1b") {
      const next = line.indexOf("\x1b", index);
      text = line.slice(index, next < 0 ? line.length : next);
      put(text.replace(/[\u0000-\u001f\u007f]/g, ""));
      index = next < 0 ? line.length : next;
      continue;
    }
    const kind = line[index + 1];
    if (kind === "[") {
      const match = /^\x1b\[([0-?]*)[ -/]*([@-~])/.exec(line.slice(index));
      if (!match) break;
      if (match[2] === "m") style = applySgr(style, match[1]!);
      else if (match[2] === "G") col = Math.max(0, (Number(match[1]) || 1) - 1);
      else if (match[2] === "C") col += Number(match[1]) || 1;
      index += match[0].length;
    } else if (kind === "]") {
      const bell = line.indexOf("\x07", index), st = line.indexOf("\x1b\\", index);
      const ends = [bell < 0 ? Infinity : bell, st < 0 ? Infinity : st];
      const end = Math.min(...ends);
      if (end === Infinity) break;
      const body = line.slice(index + 2, end);
      if (body.startsWith("8;")) {
        const href = body.slice(body.indexOf(";", 2) + 1);
        style = href ? { ...style, h: href } : (({ h: _h, ...rest }) => rest)(style);
      }
      index = end + (end === bell ? 1 : 2);
    } else index += 2;
  }
  const runs: FrameRun[] = [];
  let current: { key: string; run: { -readonly [K in keyof FrameRun]: FrameRun[K] } } | undefined;
  for (let index = 0; index < cells.length; index++) {
    const cell = cells[index];
    if (cell === null) continue;
    const piece = cell ?? { ch: " ", style: {} };
    const key = styleKey(piece.style);
    if (current && current.key === key) { current.run.t += piece.ch; continue; }
    current = { key, run: { t: piece.ch, ...piece.style } };
    runs.push(current.run);
  }
  return runs;
}

const RUN_CACHE_LIMIT = 4000;
const runCache = new Map<string, FrameRun[]>();

export function cachedFrameRuns(line: string): FrameRun[] {
  let runs = runCache.get(line);
  if (runs) return runs;
  if (runCache.size >= RUN_CACHE_LIMIT) runCache.clear();
  runs = frameRuns(line);
  runCache.set(line, runs);
  return runs;
}

export function renderFrame(frame: LiveFrame): RenderedFrame {
  return { columns: frame.columns, background: frame.background, foreground: frame.foreground,
    ...(frame.cursor ? { cursor: frame.cursor } : {}), lines: frame.lines.map(line => cachedFrameRuns(line)) };
}

export function frameRevision(frame: LiveFrame): string {
  return createHash("sha1").update(JSON.stringify([frame.columns, frame.cursor ?? null, frame.background, frame.foreground, frame.lines])).digest("base64url").slice(0, 16);
}

export interface FramePatch {
  readonly rev: string;
  readonly base?: string;
  readonly columns: number;
  readonly rows: number;
  readonly background: string;
  readonly foreground: string;
  readonly cursor?: { readonly row: number; readonly col: number };
  readonly lines?: readonly (readonly FrameRun[])[];
  readonly changes?: readonly (readonly [number, readonly FrameRun[]])[];
}

export function framePatch(frame: LiveFrame, rev: string, base?: { readonly rev: string; readonly lines: readonly string[] }): FramePatch {
  const head = { rev, columns: frame.columns, rows: frame.lines.length, background: frame.background, foreground: frame.foreground, ...(frame.cursor ? { cursor: frame.cursor } : {}) };
  if (!base || base.lines.length !== frame.lines.length) return { ...head, lines: frame.lines.map(line => cachedFrameRuns(line)) };
  const changes: [number, FrameRun[]][] = [];
  frame.lines.forEach((line, index) => { if (line !== base.lines[index]) changes.push([index, cachedFrameRuns(line)]); });
  return { ...head, base: base.rev, changes };
}
