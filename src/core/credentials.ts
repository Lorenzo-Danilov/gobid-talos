import { existsSync, readFileSync } from "node:fs";
import { cloneRuntimeEnvironment } from "./runtime-environment.js";
import { join } from "node:path";
import { updateConfigObject } from "./config-storage.js";
import { readOpenRouterCreds } from "../providers/openrouter-auth.js";
import { talosConfigDir } from "./env-paths.js";


export interface ProviderCredential {
  readonly apiKey?: string;
  readonly baseUrl?: string;
}

export type CredentialStore = Readonly<Record<string, ProviderCredential>>;

export function credentialsPath(env: NodeJS.ProcessEnv): string | null {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") return null;
  return join(talosConfigDir(env), "config.json");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return isRecord(raw) ? raw : {};
  } catch {
    return {};
  }
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function parseCredential(raw: unknown): ProviderCredential | undefined {
  if (!isRecord(raw)) return undefined;
  const apiKey = nonEmpty(raw["apiKey"]);
  const baseUrl = nonEmpty(raw["baseUrl"]);
  if (apiKey === undefined && baseUrl === undefined) return undefined;
  return {
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  };
}

function parseStore(raw: unknown): CredentialStore {
  if (!isRecord(raw)) return {};
  const out: Record<string, ProviderCredential> = {};
  for (const [id, value] of Object.entries(raw)) {
    const cred = parseCredential(value);
    if (cred) out[id] = cred;
  }
  return out;
}

export function loadCredentials(env: NodeJS.ProcessEnv): CredentialStore {
  const path = credentialsPath(env);
  if (!path) return {};
  return parseStore(readJson(path)["providers"]);
}

export function getCredential(env: NodeJS.ProcessEnv, providerId: string): ProviderCredential | undefined {
  return loadCredentials(env)[providerId];
}

function mergeCredential(current: ProviderCredential | undefined, patch: ProviderCredential): ProviderCredential | undefined {
  const next: { apiKey?: string; baseUrl?: string } = { ...current };
  if (patch.apiKey !== undefined) {
    if (patch.apiKey.trim()) next.apiKey = patch.apiKey.trim();
    else delete next.apiKey;
  }
  if (patch.baseUrl !== undefined) {
    if (patch.baseUrl.trim()) next.baseUrl = patch.baseUrl.trim();
    else delete next.baseUrl;
  }
  if (next.apiKey === undefined && next.baseUrl === undefined) return undefined;
  return next;
}

export function saveCredential(env: NodeJS.ProcessEnv, providerId: string, patch: ProviderCredential): boolean {
  const path = credentialsPath(env);
  if (!path || !providerId.trim()) return false;
  try {
    updateConfigObject(path, (current) => {
      const providers = parseStore(current["providers"]);
      const merged = mergeCredential(providers[providerId], patch);
      const nextProviders: Record<string, ProviderCredential> = { ...providers };
      if (merged) nextProviders[providerId] = merged;
      else delete nextProviders[providerId];
      const next: Record<string, unknown> = { ...current };
      if (Object.keys(nextProviders).length > 0) next["providers"] = nextProviders;
      else delete next["providers"];
      return next;
    });
    return true;
  } catch {
    return false;
  }
}

export function deleteCredential(env: NodeJS.ProcessEnv, providerId: string): boolean {
  const path = credentialsPath(env);
  if (!path || !providerId.trim()) return false;
  try {
    updateConfigObject(path, (current) => {
      const providers = parseStore(current["providers"]);
      const nextProviders: Record<string, ProviderCredential> = { ...providers };
      delete nextProviders[providerId];
      const next: Record<string, unknown> = { ...current };
      if (Object.keys(nextProviders).length > 0) next["providers"] = nextProviders;
      else delete next["providers"];
      return next;
    });
    return true;
  } catch {
    return false;
  }
}

function envVarName(providerId: string, suffix: "API_KEY" | "BASE_URL"): string {
  const norm = providerId.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  return `TALOS_${norm}_${suffix}`;
}

export function applyStoredCredentials(env: NodeJS.ProcessEnv, store?: CredentialStore): NodeJS.ProcessEnv {
  const credentials = store ?? loadCredentials(env);
  const next: NodeJS.ProcessEnv = cloneRuntimeEnvironment(env);
  for (const [id, cred] of Object.entries(credentials)) {
    if (cred.apiKey) {
      const name = envVarName(id, "API_KEY");
      if (!nonEmpty(next[name])) next[name] = cred.apiKey;
    }
    if (cred.baseUrl) {
      const name = envVarName(id, "BASE_URL");
      if (!nonEmpty(next[name])) next[name] = cred.baseUrl;
    }
  }
  return applyOpenRouterFileCreds(next);
}

function applyOpenRouterFileCreds(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const scoped = "TALOS_OPENROUTER_API_KEY";
  if (nonEmpty(env[scoped]) || nonEmpty(env["OPENROUTER_API_KEY"])) return env;
  const key = readOpenRouterCreds(env)?.apiKey?.trim();
  if (!key) return env;
  return cloneRuntimeEnvironment(env, { [scoped]: key });
}
