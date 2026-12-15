import type { PlanLimits, PlanLimitWindow } from "../core/types.js";
import { validResetAt } from "./provider-reset.js";

const UNIFIED_LABEL: Readonly<Record<string, string>> = {
  "5h": "Limite 5 ore",
  "7d": "Settimanale",
  "7d_sonnet": "Settimanale Sonnet",
  "7d_opus": "Settimanale Opus",
  "7d_oauth_apps": "Settimanale app OAuth",
};

function windowLabel(id: string): string {
  return UNIFIED_LABEL[id] ?? `Finestra ${id}`;
}

function headerNumber(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function resetEpochMs(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const asNumber = Number(value);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    const at = asNumber > 1e12 ? asNumber : asNumber * 1000;
    return validResetAt(at) ? at : undefined;
  }
  const parsed = Date.parse(value);
  return validResetAt(parsed) ? parsed : undefined;
}

export interface HeaderReader {
  get(name: string): string | null;
  forEach?(callback: (value: string, key: string) => void): void;
}

function unifiedWindows(headers: HeaderReader): PlanLimitWindow[] {
  const seen = new Map<string, { utilization?: number; resetAt?: number; status?: string }>();
  const record = (id: string): { utilization?: number; resetAt?: number; status?: string } => {
    let entry = seen.get(id);
    if (!entry) { entry = {}; seen.set(id, entry); }
    return entry;
  };
  const visit = (value: string, rawKey: string): void => {
    const key = rawKey.toLowerCase();
    const m = /^anthropic-ratelimit-unified-(?:(.+)-)?(utilization|reset|status|remaining)$/.exec(key);
    if (!m) return;
    const id = m[1] ?? "unified";
    const field = m[2]!;
    const entry = record(id);
    if (field === "utilization") {
      const n = headerNumber(value);
      if (n !== undefined) entry.utilization = n;
    } else if (field === "reset") {
      entry.resetAt = resetEpochMs(value);
    } else if (field === "status") {
      entry.status = value;
    }
  };
  if (typeof headers.forEach === "function") headers.forEach(visit);
  const out: PlanLimitWindow[] = [];
  for (const [id, entry] of seen) {
    if (entry.utilization === undefined && entry.resetAt === undefined && entry.status === undefined) continue;
    out.push({
      id,
      label: windowLabel(id),
      ...(entry.utilization !== undefined ? { utilization: Math.max(0, Math.min(1, entry.utilization)) } : {}),
      ...(entry.resetAt !== undefined ? { resetAt: entry.resetAt } : {}),
      ...(entry.status !== undefined ? { status: entry.status } : {}),
      unit: "percent",
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function standardWindows(headers: HeaderReader): PlanLimitWindow[] {
  const out: PlanLimitWindow[] = [];
  const push = (id: string, label: string, unit: string): void => {
    const limit = headerNumber(headers.get(`anthropic-ratelimit-${id}-limit`));
    const remaining = headerNumber(headers.get(`anthropic-ratelimit-${id}-remaining`));
    const resetAt = resetEpochMs(headers.get(`anthropic-ratelimit-${id}-reset`));
    if (limit === undefined && remaining === undefined) return;
    const utilization = limit && remaining !== undefined && limit > 0
      ? Math.max(0, Math.min(1, (limit - remaining) / limit))
      : undefined;
    out.push({
      id,
      label,
      ...(utilization !== undefined ? { utilization } : {}),
      ...(remaining !== undefined ? { remaining } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(resetAt !== undefined ? { resetAt } : {}),
      unit,
    });
  };
  push("requests", "Richieste al minuto", "requests");
  push("input-tokens", "Token input al minuto", "tokens");
  push("output-tokens", "Token output al minuto", "tokens");
  return out;
}

function openAiWindows(headers: HeaderReader): PlanLimitWindow[] {
  const out: PlanLimitWindow[] = [];
  const push = (id: string, label: string, unit: string): void => {
    const limit = headerNumber(headers.get(`x-ratelimit-limit-${id}`));
    const remaining = headerNumber(headers.get(`x-ratelimit-remaining-${id}`));
    if (limit === undefined && remaining === undefined) return;
    const utilization = limit && remaining !== undefined && limit > 0
      ? Math.max(0, Math.min(1, (limit - remaining) / limit))
      : undefined;
    out.push({
      id,
      label,
      ...(utilization !== undefined ? { utilization } : {}),
      ...(remaining !== undefined ? { remaining } : {}),
      ...(limit !== undefined ? { limit } : {}),
      unit,
    });
  };
  push("requests", "Richieste", "requests");
  push("tokens", "Token", "tokens");
  return out;
}

function codexWindows(headers: HeaderReader, now: number): PlanLimitWindow[] {
  const windows: PlanLimitWindow[] = [];
  for (const id of ["primary", "secondary"]) {
    const prefix = `x-codex-${id}`;
    const used = headerNumber(headers.get(`${prefix}-used-percent`));
    const minutes = headerNumber(headers.get(`${prefix}-window-minutes`));
    const epoch = resetEpochMs(headers.get(`${prefix}-reset-at`));
    const delay = headerNumber(headers.get(`${prefix}-reset-after-seconds`));
    const resetAt = epoch ?? (delay !== undefined && delay >= 0 && validResetAt(now + delay * 1000) ? now + delay * 1000 : undefined);
    if (used === undefined && resetAt === undefined) continue;
    const label = minutes === 10080 ? "Settimanale" : minutes === 300 ? "Limite 5 ore"
      : minutes ? `${minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes} min`}` : id === "primary" ? "Primaria" : "Secondaria";
    windows.push({ id, label, unit: "percent", ...(used !== undefined ? { utilization: Math.max(0, Math.min(1, used / 100)) } : {}),
      ...(resetAt !== undefined ? { resetAt } : {}) });
  }
  return windows;
}

export function planLimitsFromHeaders(
  providerId: string,
  headers: HeaderReader,
  now: number = Date.now(),
): PlanLimits | null {
  const windows = [
    ...(providerId === "chatgpt" ? codexWindows(headers, now) : []),
    ...unifiedWindows(headers),
    ...standardWindows(headers),
    ...openAiWindows(headers),
  ];
  if (!windows.length) return null;
  return { providerId, windows, capturedAt: now };
}
