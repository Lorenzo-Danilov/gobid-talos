import type { ExtensionApi } from "../extensions/types.js";
import type { ConfigurationValue } from "../extensions/configuration.js";
import { normalizePluginOptions } from "./options.js";
import { recordOrEmpty } from "../core/values.js";


export function registerPluginConfiguration(api: ExtensionApi, plugin: string, fields: Readonly<Record<string, unknown>>,
  values: Record<string, string>, persist: (next: Record<string, string>) => void): void {
  for (const [key, raw] of Object.entries(fields)) {
    const field = recordOrEmpty(raw), sensitive = field["sensitive"] === true || field["secret"] === true;
    const choices = field["options"] ?? field["enum"], multiple = field["multiple"] === true;
    const kind = multiple ? "text" : field["type"] === "boolean" ? "boolean" : field["type"] === "number" ? "number" : Array.isArray(choices) ? "choice" : "text";
    const read = (): ConfigurationValue => {
      if (sensitive) return "";
      const value = values[key] ?? field["default"];
      if (multiple) { try { return JSON.parse(String(value ?? "[]")) as string[]; } catch { return []; } }
      if (kind === "boolean") return value === true || value === "true";
      if (kind === "number") { const number = Number(value ?? 0); return Number.isFinite(number) ? number : 0; }
      return String(value ?? "");
    };
    api.registerConfigRow?.({ key: plugin + "." + key, label: String(field["title"] ?? key),
      description: String(field["description"] ?? ""), kind, provider: { plugin, tier: "user" },
      ...(kind === "choice" ? { options: choices as string[] } : {}), isLocked: sensitive, read,
      ...(!sensitive ? { write: (value: ConfigurationValue, signal: AbortSignal) => {
        signal.throwIfAborted();
        const next = normalizePluginOptions(fields, { ...values, [key]: value }, false);
        persist(next);
        for (const [name, text] of Object.entries(next)) values[name] = text;
      } } : {}) });
  }
}
