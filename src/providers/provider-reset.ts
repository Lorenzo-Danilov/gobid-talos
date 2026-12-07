import { stripVTControlCharacters } from "node:util";

export const cleanProviderText = (text: string): string => stripVTControlCharacters(text).replace(/[’‘]/g, "'");
export const validResetAt = (value: number): boolean => Number.isFinite(value) && value > 0 && value <= 8.64e15;

function epoch(value: string, now: number): number | undefined {
  const n = Number(value);
  const at = Number.isFinite(n) && n > 0 ? (n < 1e12 ? n * 1000 : n) : Date.parse(value);
  return validResetAt(at) && at > now ? at : undefined;
}

function nextClockTime(hour: number, minute: number, zone: string | undefined, now: number): number | undefined {
  if (hour > 23 || minute > 59) return undefined;
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      ...(zone ? { timeZone: zone } : {}), year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    const local = (at: number): number => {
      const parts = Object.fromEntries(fmt.formatToParts(at).map(p => [p.type, p.value]));
      return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day),
        Number(parts.hour), Number(parts.minute), Number(parts.second));
    };
    const today = new Date(local(now));
    for (let day = 0; day <= 1; day++) {
      const target = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + day, hour, minute);
      let at = target;
      for (let i = 0; i < 4; i++) at += target - local(at);
      if (local(at) === target && at > now) return at;
      if (local(at) !== target && target > local(now)) return undefined;
    }
  } catch { }
  return undefined;
}

export function providerResetAt(original: string, now = Date.now()): number | undefined {
  const text = cleanProviderText(original);
  const absolute = text.match(/\b(?:resets?_at|resetAt|resetsAt)["']?\s*[:=]\s*["']?([^\s,"'}]+)/i);
  if (absolute) {
    const at = epoch(absolute[1]!, now);
    if (at !== undefined) return at;
  }
  const retry = text.match(/\b(retry_after_ms|retryAfterMs|retry_after_seconds|retry_after|resets?_in_seconds)["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i);
  if (retry) {
    const delay = Number(retry[2]) * (/ms$/i.test(retry[1]!) ? 1 : 1000);
    if (delay > 0 && validResetAt(now + delay)) return now + delay;
  }
  const relative = text.match(/\b(?:resets? in|try again in|retry after)\s+((?:\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\s*)+)/i);
  if (relative) {
    let delay = 0;
    for (const part of relative[1]!.matchAll(/(\d+(?:\.\d+)?)\s*(h\w*|m\w*|s\w*)/gi)) {
      delay += Number(part[1]) * (/^h/i.test(part[2]!) ? 3_600_000 : /^m/i.test(part[2]!) ? 60_000 : 1000);
    }
    if (delay > 0 && validResetAt(now + delay)) return now + delay;
  }
  const iso = text.match(/\bresets?\s+(?:at\s+|on\s+)?(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2}))/i);
  if (iso) return epoch(iso[1]!, now);
  const clock = text.match(/\bresets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?/i);
  if (!clock || (!clock[2] && !clock[3])) return undefined;
  let hour = Number(clock[1]);
  if (clock[3]) {
    if (hour < 1 || hour > 12) return undefined;
    hour = hour % 12 + (/pm/i.test(clock[3]) ? 12 : 0);
  }
  return nextClockTime(hour, Number(clock[2] ?? 0), clock[4]?.trim(), now);
}

export function errorTimingDetail(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const allowed = ["resets_at", "reset_at", "resetAt", "retry_after", "retry_after_seconds", "retry_after_ms"];
  const fields = Object.fromEntries(Object.entries(raw).filter(([key, value]) =>
    allowed.includes(key) && (typeof value === "string" || typeof value === "number")));
  return Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : "";
}
