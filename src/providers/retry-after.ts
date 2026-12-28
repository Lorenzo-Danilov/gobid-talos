export const MAX_RETRY_AFTER_MS = 10 * 60_000;

export function retryAfter(headers: Headers, now = Date.now()): { readonly retryAfterMs?: number } {
  const precise = headers.get("retry-after-ms")?.trim(), value = headers.get("retry-after")?.trim();
  const wait = precise && /^\d+(?:\.\d+)?$/.test(precise) ? Number(precise)
    : !value ? NaN : /^\d+(?:\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(wait) ? { retryAfterMs: Math.max(0, Math.round(wait)) } : {};
}
