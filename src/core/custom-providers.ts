import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { globalConfigFile } from "./global-config-file.js";
import { normalizeGatewayAuth, type GatewayAuth } from "../providers/gateway-presets.js";

export interface StoredCustomProvider extends GatewayAuth {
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

function valid(input: StoredCustomProvider): StoredCustomProvider {
  if (!/^custom-[a-z0-9][a-z0-9-]{0,50}$/.test(input.id)) throw new Error("Identificatore provider non valido.");
  const label = input.label.trim(), models = [...new Set(input.models.map(model => model.trim()).filter(Boolean))];
  if (!label || label.length > 80 || /[\x00-\x1f\x7f]/.test(label)) throw new Error("Nome provider non valido.");
  if (!models.length || models.length > 500 || models.some(model => model.length > 200 || /[\s\x00-\x1f\x7f]/.test(model))) throw new Error("Specifica almeno un ID modello valido (massimo 500).");
  return { id: input.id, label, baseUrl: normalizeProviderEndpoint(input.baseUrl), apiKey: input.apiKey.trim(), models,
    ...normalizeGatewayAuth({ keyHeader: input.keyHeader, headers: input.headers }) };
}
export function loadCustomProviders(env: NodeJS.ProcessEnv): readonly StoredCustomProvider[] {
  try {
    const raw = readConfigObject(globalConfigFile(env))["customProviders"];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    return Object.entries(raw).flatMap(([id, value]) => {
      try { return [valid({ ...(value as StoredCustomProvider), id })]; } catch { return []; }
    });
  } catch { return []; }
}
export function customProviderProblems(env: NodeJS.ProcessEnv): readonly { readonly id: string; readonly reason: string }[] {
  let raw: unknown;
  try { raw = readConfigObject(globalConfigFile(env))["customProviders"]; } catch { return []; }
  if (raw === undefined) return [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [{ id: "customProviders", reason: "serve un oggetto con un servizio per voce" }];
  return Object.entries(raw).flatMap(([id, value]) => {
    try { valid({ ...(value as StoredCustomProvider), id }); return []; }
    catch (error) { return [{ id, reason: error instanceof TypeError ? "campi mancanti o non validi: servono label, baseUrl, apiKey e models" : (error as Error).message }]; }
  });
}
export function saveCustomProvider(env: NodeJS.ProcessEnv, input: StoredCustomProvider, createOnly = false): void {
  const provider = valid(input);
  updateConfigObject(globalConfigFile(env), current => {
    const saved = current["customProviders"];
    const providers = saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, unknown> : {};
    if (createOnly && Object.hasOwn(providers, provider.id)) throw new Error("Esiste già un provider con questo nome.");
    return { ...current, customProviders: { ...providers, [provider.id]: provider } };
  });
}
export function removeCustomProvider(env: NodeJS.ProcessEnv, id: string): void {
  updateConfigObject(globalConfigFile(env), current => {
    const saved = current["customProviders"];
    const providers = saved && typeof saved === "object" && !Array.isArray(saved) ? { ...saved } as Record<string, unknown> : {};
    delete providers[id];
    return { ...current, customProviders: providers };
  });
}
