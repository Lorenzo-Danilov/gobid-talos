import { loadCustomProviders, saveCustomProvider, removeCustomProvider } from "../core/custom-providers.js";
import { tr } from "./i18n.js";

import { PROVIDER_CATALOG, type ProviderSpec } from "../providers/catalog.js";
import { keyCommand } from "../providers/key-command.js";
import { CLOUDFLARE_ID, filledBaseUrl } from "../providers/hosted-providers.js";
import { BEDROCK_ID, VERTEX_ID } from "../providers/anthropic-cloud.js";
import { BEDROCK_CHAT_ID, VERTEX_GEMINI_ID } from "../providers/cloud-chat.js";
import { AZURE_ID } from "../providers/azure-openai.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { saveCredential, deleteCredential, loadCredentials } from "../core/credentials.js";
import { scopedEnvName, envText } from "../core/env-paths.js";

export interface ProviderRow {
  readonly id: string;
  readonly label: string;
  readonly kind: ProviderSpec["kind"];
  readonly configured: boolean;
  readonly active: boolean;
  readonly needsKey: boolean;
  readonly source: "env" | "saved" | "local" | "account" | null;
  readonly modelCount: number;
  readonly baseUrl: string | null;
  readonly spec: ProviderSpec;
  readonly login?: readonly string[];
}

const SUBSCRIPTION_ROWS = [
  { id: "claude-code", label: "Claude Code (Claude Pro/Max)", kind: "anthropic", login: ["claude", "auth", "login"] },
  { id: "chatgpt", label: "ChatGPT / Codex (Plus/Pro)", kind: "openai", login: ["codex", "login"] },
  { id: "gemini-cli", label: "Gemini (account Google)", kind: "openai", login: ["gemini"] },
] as const;

function keySource(env: NodeJS.ProcessEnv, spec: ProviderSpec, saved: boolean): "env" | "saved" | "local" | null {
  if (!spec.envKey) return "local";
  const scoped = scopedEnvName(spec.id, "API_KEY");
  const rawKey = envText(env, spec.envKey);
  if (rawKey) return "env";
  if (saved) return "saved";
  if (envText(env, scoped)) return "env";
  return null;
}

function currentBaseUrl(env: NodeJS.ProcessEnv, spec: ProviderSpec): string | null {
  const scoped = envText(env, scopedEnvName(spec.id, "BASE_URL"));
  if (scoped) return scoped;
  if (spec.baseUrlEnv) {
    const host = envText(env, spec.baseUrlEnv);
    if (host) return /\/v\d+\/?$/.test(host) ? host.replace(/\/$/, "") : `${host.replace(/\/$/, "")}/v1`;
    return spec.defaultBaseUrl ?? null;
  }
  return filledBaseUrl(spec.baseUrl ?? "", env) || null;
}

export function providerRows(
  env: NodeJS.ProcessEnv,
  registry: ProviderRegistry,
  currentModel: string,
): readonly ProviderRow[] {
  const resolved = registry.resolve(currentModel);
  const activeId = resolved ? resolved.provider.id : null;
  const saved = loadCredentials(env);
  const rows: ProviderRow[] = PROVIDER_CATALOG.map((spec) => {
    const inRegistry = Boolean(registry.get(spec.id));
    const needsKey = Boolean(spec.envKey);
    const baseUrl = currentBaseUrl(env, spec);
    const source = !baseUrl && spec.kind !== "anthropic"
      ? null
      : keySource(env, spec, Boolean(saved[spec.id]?.apiKey || keyCommand(env, spec.id)));
    return {
      id: spec.id,
      label: spec.label,
      kind: spec.kind,
      configured: inRegistry,
      active: spec.id === activeId,
      needsKey,
      source,
      modelCount: spec.models.length,
      baseUrl,
      spec,
    };
  });
  for (const custom of loadCustomProviders(env)) {
    rows.push({ id: custom.id, label: custom.label, kind: "openai", configured: !!registry.get(custom.id), active: custom.id === activeId,
      needsKey: true, source: "saved", modelCount: custom.models.length,
      baseUrl: envText(env, scopedEnvName(custom.id, "BASE_URL")) || custom.baseUrl,
      spec: { id: custom.id, label: custom.label, kind: "openai", envKey: scopedEnvName(custom.id, "API_KEY"), baseUrl: custom.baseUrl, models: custom.models } });
  }
  for (const id of [BEDROCK_ID, BEDROCK_CHAT_ID, VERTEX_ID, VERTEX_GEMINI_ID, AZURE_ID]) {
    const provider = registry.get(id), kind = [BEDROCK_ID, VERTEX_ID].includes(id) ? "anthropic" : "openai";
    if (provider) rows.push({ id, label: provider.label ?? id, kind, configured: true, active: id === activeId, needsKey: false, source: "env",
      modelCount: provider.models.length, baseUrl: null, spec: { id, label: provider.label ?? id, kind, envKey: "", models: [] } });
  }
  for (const sub of SUBSCRIPTION_ROWS) {
    const configured = Boolean(registry.get(sub.id));
    rows.push({
      id: sub.id, label: sub.label, kind: sub.kind, configured, active: sub.id === activeId,
      needsKey: false, source: configured ? "account" : null, modelCount: registry.get(sub.id)?.models.length ?? 0,
      baseUrl: null, spec: { id: sub.id, label: sub.label, kind: sub.kind, envKey: "", models: [] }, login: sub.login,
    });
  }
  return [...rows].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.configured !== b.configured) return a.configured ? -1 : 1;
    return 0;
  });
}

export function rowStatusLabel(row: ProviderRow): string {
  if (row.active) return tr("attivo", "active");
  if (row.source === "local") return tr("locale", "local");
  if (row.source === "account") return tr("collegato", "connected");
  if (row.source === "env") return tr("configurato (env)", "configured (env)");
  if (row.source === "saved") return tr("configurato", "configured");
  return tr("da configurare", "not configured");
}

export function providerKeyHint(spec: ProviderSpec): string {
  switch (spec.id) {
    case "openrouter":
      return tr("ottieni la chiave su https://openrouter.ai/keys (sk-or-...) o usa il login OAuth", "Get a key at https://openrouter.ai/keys (sk-or-...) or sign in with OAuth");
    case "anthropic":
      return tr("ottieni la chiave su https://console.anthropic.com/settings/keys (sk-ant-...)", "Get a key at https://console.anthropic.com/settings/keys (sk-ant-...)");
    case "openai":
      return tr("ottieni la chiave su https://platform.openai.com/api-keys (sk-...)", "Get a key at https://platform.openai.com/api-keys (sk-...)");
    case "ollama":
      return tr("provider locale: imposta solo l'endpoint (default http://localhost:11434/v1)", "Local provider: set the endpoint only (default http://localhost:11434/v1)");
    case "lmstudio":
      return tr("provider locale: avvia il server di LM Studio (default http://127.0.0.1:1234/v1)", "Local provider: start the LM Studio server (default http://127.0.0.1:1234/v1)");
    case "opensource":
      return tr("collega l'endpoint /v1 di Unsloth, vLLM, llama.cpp o qualsiasi server OpenAI-compatible", "Connect the /v1 endpoint of Unsloth, vLLM, llama.cpp or any OpenAI-compatible server");
    case "xai":
      return tr("ottieni la chiave xAI per Grok su https://console.x.ai (XAI_API_KEY)", "Get an xAI key for Grok at https://console.x.ai (XAI_API_KEY)");
    case CLOUDFLARE_ID:
      return tr("imposta la API key e, nell'ambiente, il codice dell'account (CLOUDFLARE_ACCOUNT_ID)", "Set the API key and, in the environment, the account ID (CLOUDFLARE_ACCOUNT_ID)");
    default:
      return spec.envKey ? tr("imposta la API key (variabile {p0})", "Set the API key ({p0} variable)", { p0: spec.envKey }) : tr("provider locale: nessuna chiave", "Local provider: no key required");
  }
}


export interface SaveOutcome {
  readonly ok: boolean;
  readonly error?: string;
}

export function saveProviderKey(env: NodeJS.ProcessEnv, providerId: string, apiKey: string): SaveOutcome {
  const custom = loadCustomProviders(env).find(provider => provider.id === providerId);
  if (custom) {
    try { saveCustomProvider(env, { ...custom, apiKey: apiKey.trim() }); return { ok: true }; }
    catch (error) { return { ok: false, error: (error as Error).message }; }
  }
  const key = apiKey.trim();
  if (!key) return { ok: false, error: tr("API key vuota", "Empty API key") };
  const ok = saveCredential(env, providerId, { apiKey: key });
  return ok ? { ok: true } : { ok: false, error: tr("impossibile salvare (config globale disattivata?)", "Unable to save (global configuration disabled?)") };
}

export function saveProviderBaseUrl(env: NodeJS.ProcessEnv, providerId: string, baseUrl: string): SaveOutcome {
  const custom = loadCustomProviders(env).find(provider => provider.id === providerId);
  if (custom) {
    try { saveCustomProvider(env, { ...custom, baseUrl: baseUrl.trim() }); return { ok: true }; }
    catch (error) { return { ok: false, error: (error as Error).message }; }
  }
  const ok = saveCredential(env, providerId, { baseUrl: baseUrl.trim() });
  return ok ? { ok: true } : { ok: false, error: tr("impossibile salvare l'endpoint", "Unable to save the endpoint") };
}

export function removeProvider(env: NodeJS.ProcessEnv, providerId: string): SaveOutcome {
  if (loadCustomProviders(env).some(provider => provider.id === providerId)) {
    try { removeCustomProvider(env, providerId); return { ok: true }; }
    catch (error) { return { ok: false, error: (error as Error).message }; }
  }
  const ok = deleteCredential(env, providerId);
  return ok ? { ok: true } : { ok: false, error: tr("impossibile rimuovere la credenziale", "Unable to remove the credential") };
}

export function isRemovable(env: NodeJS.ProcessEnv, providerId: string): boolean {
  return Boolean(loadCustomProviders(env).some(provider => provider.id === providerId) || loadCredentials(env)[providerId]?.apiKey || loadCredentials(env)[providerId]?.baseUrl);
}

export type ProviderAction = "set-key" | "set-endpoint" | "oauth" | "login" | "remove" | "use-model" | "back";

export interface ActionOption {
  readonly action: ProviderAction;
  readonly label: string;
  readonly detail: string;
}

export function actionsFor(env: NodeJS.ProcessEnv, row: ProviderRow): readonly ActionOption[] {
  const out: ActionOption[] = [];
  if (row.login) {
    const cli = row.login[0]!;
    out.push({
      action: "login",
      label: row.configured ? tr("accedi di nuovo", "sign in again") : tr("accedi con l'abbonamento", "sign in with your subscription"),
      detail: tr("avvia `{p0}`: serve il CLI ufficiale installato", "Runs `{p0}`: the official CLI must be installed", { p0: row.login.join(" ") })
        + (cli === "claude" ? " (npm install -g @anthropic-ai/claude-code)"
          : cli === "gemini" ? " (npm install -g @google/gemini-cli)" : " (npm install -g @openai/codex)"),
    });
    if (row.configured) {
      out.push({ action: "use-model", label: tr("scegli un modello di questo provider", "choose a model from this provider"), detail: tr("apre il picker dei modelli", "opens the model picker") });
    }
    out.push({ action: "back", label: tr("← torna all'elenco", "← back to the list"), detail: "" });
    return out;
  }
  if (row.needsKey) {
    out.push({
      action: "set-key",
      label: row.source === "saved" || row.source === "env" ? tr("aggiorna API key", "update API key") : tr("imposta API key", "set API key"),
      detail: providerKeyHint(row.spec),
    });
    if (row.id === "openrouter") {
      out.push({ action: "oauth", label: tr("accedi con OAuth (browser)", "sign in with OAuth (browser)"), detail: tr("autorizza su openrouter.ai senza incollare la chiave", "authorize on openrouter.ai without pasting a key") });
    }
  }
  out.push({
    action: "set-endpoint",
    label: tr("imposta endpoint (baseUrl)", "set endpoint (baseUrl)"),
    detail: row.baseUrl ? tr("attuale: {p0}", "current: {p0}", { p0: row.baseUrl }) : tr("endpoint API personalizzato", "custom API endpoint"),
  });
  if (row.configured) {
    out.push({ action: "use-model", label: tr("scegli un modello di questo provider", "choose a model from this provider"), detail: tr("apre il picker dei modelli", "opens the model picker") });
  }
  if (isRemovable(env, row.id)) {
    out.push({ action: "remove", label: tr("rimuovi credenziale salvata", "remove saved credential"), detail: tr("elimina chiave/endpoint dal config", "removes the key/endpoint from configuration") });
  }
  out.push({ action: "back", label: tr("← torna all'elenco", "← back to the list"), detail: "" });
  return out;
}
