import type { PluginHook } from "../plugins/manifest.js";


export { HOOK_EVENTS, type HookEvent } from "./spec.js";
import { normalizeHookSpec, type HookEvent } from "./spec.js";
import { recordOrEmpty } from "../core/values.js";
export type HookScope = "user" | "project" | "managed";
export interface CommandHook extends PluginHook {
  readonly id: string;
  readonly description: string;
  readonly event: HookEvent;
  readonly enabled: boolean;
  readonly env?: Readonly<Record<string, string>>;
}
export const hookId = (value: unknown): string => {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value) || ["constructor", "prototype", "__proto__"].includes(value)) throw new Error("Nome hook non valido: usa lettere minuscole, numeri e trattini");
  return value;
};
export function normalizeHook(value: unknown, id?: string): CommandHook {
  const raw = recordOrEmpty(value), spec = normalizeHookSpec(raw);
  const description = raw["description"] ?? "";
  if (typeof description !== "string" || description.length > 2000) throw new Error("Descrizione hook non valida");
  if (raw["enabled"] !== undefined && typeof raw["enabled"] !== "boolean") throw new Error("enabled deve essere true o false");
  const env = recordOrEmpty(raw["env"]);
  if (raw["env"] !== undefined && (!raw["env"] || typeof raw["env"] !== "object" || Array.isArray(raw["env"]) || Object.entries(env).some(([key, value]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== "string" || value.length > 16000))) throw new Error("env deve contenere nomi e valori testuali validi");
  return { ...spec, id: hookId(id ?? raw["id"]), event: spec.event as HookEvent, description, enabled: raw["enabled"] !== false,
    ...(raw["env"] !== undefined ? { env: env as Record<string, string> } : {}) };
}
