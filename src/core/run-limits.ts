import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { globalConfigPath } from "./global-config-file.js";

export interface BudgetLimits { readonly turns?: number; readonly tokens?: number; readonly costUsd?: number }
export type LimitKind = keyof BudgetLimits;
export type LimitChoices = Readonly<Partial<Record<LimitKind, number | null>>>;
export interface LimitStatus { readonly kind: LimitKind; readonly used: number; readonly limit?: number; readonly remaining?: number; readonly company?: number }

export const LIMIT_KINDS: readonly LimitKind[] = ["costUsd", "tokens", "turns"];
const FIELD = "limits";

export function isLimitKind(value: unknown): value is LimitKind {
  return LIMIT_KINDS.includes(value as LimitKind);
}

export function validLimit(kind: LimitKind, value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && (kind === "costUsd" || Number.isInteger(value));
}

function storedLimits(config: Readonly<Record<string, unknown>>): BudgetLimits {
  const stored = config[FIELD];
  if (!stored || typeof stored !== "object") return {};
  return Object.fromEntries(LIMIT_KINDS.flatMap(kind => {
    const value = (stored as Record<string, unknown>)[kind];
    return validLimit(kind, value) ? [[kind, value]] : [];
  }));
}

export function savedLimits(env: NodeJS.ProcessEnv): BudgetLimits {
  const path = globalConfigPath(env);
  try { return path === null ? {} : storedLimits(readConfigObject(path)); } catch { return {}; }
}

export function saveLimit(env: NodeJS.ProcessEnv, kind: LimitKind, value: number | null): boolean {
  const path = globalConfigPath(env);
  if (path === null) return false;
  updateConfigObject(path, current => {
    const { [kind]: _replaced, ...others } = storedLimits(current), next = value === null ? others : { ...others, [kind]: value };
    const { [FIELD]: _previous, ...config } = current;
    return Object.keys(next).length ? { ...config, [FIELD]: next } : config;
  });
  return true;
}
