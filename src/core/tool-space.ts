import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { projectStateDir } from "./env-paths.js";
import { withMemoryLock } from "./memory-lock.js";

export const TOOL_SPACE_FILE = "tool-space.json";
export const MAX_AXES = 32;
export const MAX_POINTS = 512;
export const MAX_NOTE_CHARS = 200;
export const DEFAULT_MAX_ANGLE = 60;

const AXIS_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,128}$/;

export type Coords = Readonly<Record<string, number>>;

export interface ToolPoint {
  readonly coords: Coords;
  readonly note?: string;
}

export interface ToolSpace {
  readonly version: 1;
  readonly axes: readonly string[];
  readonly points: Readonly<Record<string, ToolPoint>>;
}

export interface ToolSpaceUpdate {
  readonly axes?: readonly string[];
  readonly removeAxes?: readonly string[];
  readonly points?: readonly { readonly tool: string; readonly coords: unknown; readonly note?: string }[];
  readonly remove?: readonly string[];
}

export interface ToolSpaceChange {
  readonly space: ToolSpace;
  readonly placed: readonly string[];
  readonly removed: readonly string[];
  readonly dropped: readonly string[];
}

export interface RadarHit {
  readonly tool: string;
  readonly cos: number;
  readonly angle: number;
  readonly note?: string;
}

export class ToolSpaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolSpaceError";
  }
}

export const EMPTY_TOOL_SPACE: ToolSpace = { version: 1, axes: [], points: {} };

export function toolSpacePath(cwd: string, env: NodeJS.ProcessEnv): string {
  return join(projectStateDir(cwd, env), TOOL_SPACE_FILE);
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

export function cosine(a: Coords, b: Coords): number {
  let dot = 0, aa = 0, bb = 0;
  for (const value of Object.values(a)) aa += value * value;
  for (const [axis, value] of Object.entries(b)) {
    bb += value * value;
    dot += value * (a[axis] ?? 0);
  }
  if (aa === 0 || bb === 0) return 0;
  return clampUnit(dot / Math.sqrt(aa * bb));
}

export function angleDeg(cos: number): number {
  return Math.acos(clampUnit(cos)) * 180 / Math.PI;
}

export function parseCoords(axes: readonly string[], input: unknown, label: string): Coords {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ToolSpaceError(`${label}: le coordinate sono un oggetto asse -> numero`);
  }
  const entries: [string, number][] = [];
  for (const [axis, value] of Object.entries(input)) {
    if (!axes.includes(axis)) {
      throw new ToolSpaceError(`${label}: asse sconosciuto "${axis}" (assi: ${axes.join(", ") || "nessuno"})`);
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < -1 || value > 1) {
      throw new ToolSpaceError(`${label}: "${axis}" deve essere un numero fra -1 e 1`);
    }
    if (value !== 0) entries.push([axis, value]);
  }
  if (!entries.length) throw new ToolSpaceError(`${label}: vettore nullo, serve almeno un asse diverso da 0`);
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
}

export function applyUpdate(space: ToolSpace, update: ToolSpaceUpdate): ToolSpaceChange {
  const removedAxes = new Set(update.removeAxes ?? []);
  const axes = space.axes.filter((axis) => !removedAxes.has(axis));
  for (const axis of update.axes ?? []) {
    if (!AXIS_NAME.test(axis)) throw new ToolSpaceError(`asse non valido "${axis}": minuscole, cifre, _ o -, massimo 32 caratteri`);
    if (!axes.includes(axis)) axes.push(axis);
  }
  if (axes.length > MAX_AXES) throw new ToolSpaceError(`troppi assi: ${axes.length} (massimo ${MAX_AXES})`);

  const points = new Map<string, ToolPoint>();
  const dropped: string[] = [];
  for (const [tool, point] of Object.entries(space.points)) {
    const kept = Object.entries(point.coords).filter(([axis]) => axes.includes(axis));
    if (!kept.length) { dropped.push(tool); continue; }
    points.set(tool, { coords: Object.fromEntries(kept), ...(point.note ? { note: point.note } : {}) });
  }

  const removed: string[] = [];
  for (const tool of update.remove ?? []) if (points.delete(tool)) removed.push(tool);

  const placed: string[] = [];
  for (const entry of update.points ?? []) {
    if (!TOOL_NAME.test(entry.tool)) throw new ToolSpaceError(`nome di strumento non valido: "${entry.tool}"`);
    const note = entry.note?.replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_CHARS);
    points.set(entry.tool, { coords: parseCoords(axes, entry.coords, entry.tool), ...(note ? { note } : {}) });
    if (!placed.includes(entry.tool)) placed.push(entry.tool);
  }
  if (points.size > MAX_POINTS) throw new ToolSpaceError(`troppi strumenti nella mappa: ${points.size} (massimo ${MAX_POINTS})`);

  const sorted = [...points.entries()].sort(([a], [b]) => a.localeCompare(b));
  return { space: { version: 1, axes, points: Object.fromEntries(sorted) }, placed, removed, dropped };
}

export function radar(
  space: ToolSpace,
  query: Coords,
  options: { readonly maxAngle?: number; readonly limit?: number; readonly exclude?: string } = {},
): readonly RadarHit[] {
  const maxAngle = options.maxAngle ?? DEFAULT_MAX_ANGLE;
  return Object.entries(space.points)
    .filter(([tool]) => tool !== options.exclude)
    .map(([tool, point]): RadarHit => {
      const cos = cosine(query, point.coords);
      return { tool, cos, angle: angleDeg(cos), ...(point.note ? { note: point.note } : {}) };
    })
    .filter((hit) => hit.angle <= maxAngle + 1e-9)
    .sort((a, b) => b.cos - a.cos || a.tool.localeCompare(b.tool))
    .slice(0, Math.max(1, options.limit ?? 8));
}

export function loadToolSpace(path: string): ToolSpace {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return EMPTY_TOOL_SPACE;
    throw err;
  }
  try {
    const parsed = JSON.parse(raw) as { axes?: unknown; points?: unknown };
    const axes = Array.isArray(parsed.axes) ? parsed.axes.map(String) : [];
    const stored = typeof parsed.points === "object" && parsed.points !== null ? Object.entries(parsed.points) : [];
    const points = stored.map(([tool, point]) => {
      const { coords, note } = (point ?? {}) as { coords?: unknown; note?: unknown };
      return { tool, coords, ...(typeof note === "string" ? { note } : {}) };
    });
    return applyUpdate(EMPTY_TOOL_SPACE, { axes, points }).space;
  } catch (err) {
    throw new ToolSpaceError(`mappa degli strumenti non leggibile (${path}): ${(err as Error).message}`);
  }
}

export function updateToolSpace(path: string, update: ToolSpaceUpdate): ToolSpaceChange {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  return withMemoryLock(dir, () => {
    const change = applyUpdate(loadToolSpace(path), update);
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(change.space, null, 2)}\n`, "utf8");
    renameSync(temporary, path);
    return change;
  });
}
