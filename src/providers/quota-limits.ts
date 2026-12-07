import type { PlanLimits, PlanLimitWindow } from "../core/types.js";
import { cleanProviderText, providerResetAt, validResetAt } from "./provider-reset.js";

export function rejectedQuotaWindows(limits?: PlanLimits): readonly PlanLimitWindow[] {
  return limits?.windows.filter(w => w.status === "rejected" && !w.id.startsWith("overage")) ?? [];
}

export function quotaResetAt(limits?: PlanLimits): number | undefined {
  const times = rejectedQuotaWindows(limits).map(w => w.resetAt).filter((at): at is number => at !== undefined && validResetAt(at));
  return times.length ? Math.max(...times) : undefined;
}

export function quotaLimitsFromError(providerId: string, original: string, limits?: PlanLimits, now = Date.now()): PlanLimits | undefined {
  const text = cleanProviderText(original);
  const resetAt = providerResetAt(text, now);
  const session = /\b(?:5[ -]?(?:h(?:our)?s?)|five[ -]hours?)\b/i.test(text)
    || (providerId === "claude-code" && /\bsession[_\s-]*limit/i.test(text));
  const weekly = /\bweekly[_\s-]*limit/i.test(text);
  const id = session ? "5h" : weekly ? "7d" : undefined;
  const label = session ? "Limite 5 ore" : weekly ? "Settimanale" : "Quota provider";
  const windows = [...(limits?.windows ?? [])];
  const index = windows.findIndex(w => (id && (w.id === id || w.label === label))
    || (!id && w.status === "rejected" && !w.id.startsWith("overage")));
  if (index >= 0) {
    const previous = windows[index]!;
    windows[index] = { ...previous, status: "rejected", ...(previous.resetAt === undefined && resetAt !== undefined ? { resetAt } : {}) };
  } else if (id || (resetAt !== undefined && !rejectedQuotaWindows(limits).length)) {
    windows.push({ id: id ?? "quota", label, status: "rejected", unit: "percent", ...(resetAt !== undefined ? { resetAt } : {}) });
  }
  if (!windows.length) return limits;
  return { providerId, windows, capturedAt: limits?.capturedAt ?? now };
}
