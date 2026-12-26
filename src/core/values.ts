export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function distinct<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

export function distinctNonEmpty(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function recordOrEmpty(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function clampFinite(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

export function clampScore(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function asString(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export const isLooseRecord: (value: unknown) => value is Record<string, any> = isRecord;

export const isString = (value: unknown) => typeof value === "string";

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function nonNegativeNumber(value: unknown): number | undefined {
  return isFiniteNumber(value) && value >= 0 ? value : undefined;
}

export function listOrEmpty<T>(read: () => readonly T[]): readonly T[] {
  try { return read(); } catch { return []; }
}

export function switchedOn(value: unknown): boolean {
  return /^(1|true|yes|on)$/i.test(String(value ?? "").trim());
}

export const clampRange = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
