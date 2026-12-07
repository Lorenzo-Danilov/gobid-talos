import { join } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { readConfigObject, updateConfigObject } from "./config-storage.js";

export interface CustomProviderConfig {
  readonly id: string;
  readonly label: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly models: readonly string[];
}
export function normalizeProviderEndpoint(value: string): string {
  const url = new URL(value.trim());
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error("Usa un endpoint HTTP/HTTPS senza credenziali, query o frammenti.");
  url.pathname = url.pathname.replace(/\/(chat\/completions|models)\/?$/, "").replace(/\/$/, "");
  if (!url.pathname || url.pathname === "/") url.pathname = url.hostname === "openrouter.ai" ? "/api/v1" : "/v1";
  return url.href.replace(/\/$/, "");
}
function path(env: NodeJS.ProcessEnv): string {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Configurazione globale disattivata.");
  return join(talosConfigDir(env), "config.json");
}
function valid(input: CustomProviderConfig): CustomProviderConfig {
  if (!/^custom-[a-z0-9][a-z0-9-]{0,50}$/.test(input.id)) throw new Error("Identificatore provider non valido.");
  const label = input.label.trim(), models = [...new Set(input.models.map(model => model.trim()).filter(Boolean))];
  if (!label || label.length > 80 || /[\x00-\x1f\x7f]/.test(label)) throw new Error("Nome provider non valido.");
  if (!models.length || models.length > 500 || models.some(model => model.length > 200 || /[\s\x00-\x1f\x7f]/.test(model))) throw new Error("Specifica almeno un ID modello valido (massimo 500).");
  return { id: input.id, label, baseUrl: normalizeProviderEndpoint(input.baseUrl), apiKey: input.apiKey.trim(), models };
}
export function loadCustomProviders(env: NodeJS.ProcessEnv): readonly CustomProviderConfig[] {
  try {
    const raw = readConfigObject(path(env))["customProviders"];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    return Object.entries(raw).flatMap(([id, value]) => {
      try { return [valid({ ...(value as CustomProviderConfig), id })]; } catch { return []; }
    });
  } catch { return []; }
}
export function saveCustomProvider(env: NodeJS.ProcessEnv, input: CustomProviderConfig, createOnly = false): void {
  const provider = valid(input);
  updateConfigObject(path(env), current => {
    const saved = current["customProviders"];
    const providers = saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, unknown> : {};
    if (createOnly && Object.hasOwn(providers, provider.id)) throw new Error("Esiste già un provider con questo nome.");
    return { ...current, customProviders: { ...providers, [provider.id]: provider } };
  });
}
export function removeCustomProvider(env: NodeJS.ProcessEnv, id: string): void {
  updateConfigObject(path(env), current => {
    const saved = current["customProviders"];
    const providers = saved && typeof saved === "object" && !Array.isArray(saved) ? { ...saved } as Record<string, unknown> : {};
    delete providers[id];
    return { ...current, customProviders: providers };
  });
}
