import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadCredentials } from "../core/credentials.js";
import { talosConfigDir } from "../core/env-paths.js";


const AUTH_BASE = "https://openrouter.ai/auth";
const KEYS_EXCHANGE_URL = "https://openrouter.ai/api/v1/auth/keys";
const KEY_INFO_URL = "https://openrouter.ai/api/v1/key";

export interface OpenRouterCreds {
  readonly apiKey: string;
  readonly source: "manual" | "oauth";
  readonly obtainedAt: number;
}


export function credsPath(env: NodeJS.ProcessEnv): string | null {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") return null;
  const override = String(env["TALOS_OPENROUTER_CREDS_FILE"] ?? "").trim();
  if (override) return override;
  return join(talosConfigDir(env), "openrouter.json");
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null;
    const data = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function readOpenRouterCreds(env: NodeJS.ProcessEnv): OpenRouterCreds | null {
  const fromEnv = String(env["TALOS_OPENROUTER_API_KEY"] ?? env["OPENROUTER_API_KEY"] ?? "").trim();
  if (fromEnv) return { apiKey: fromEnv, source: "manual", obtainedAt: 0 };
  const path = credsPath(env);
  if (!path) return null;
  const json = readJson(path);
  if (!json) return null;
  const apiKey = String(json["apiKey"] ?? "").trim();
  if (!apiKey) return null;
  const source = json["source"] === "oauth" ? "oauth" : "manual";
  return { apiKey, source, obtainedAt: Number(json["obtainedAt"] ?? 0) };
}

export function writeOpenRouterCreds(env: NodeJS.ProcessEnv, creds: OpenRouterCreds): boolean {
  const path = credsPath(env);
  if (!path) return false;
  try {
    mkdirSync(dirname(path), { recursive: true });
    const body = JSON.stringify(
      { apiKey: creds.apiKey, source: creds.source, obtainedAt: creds.obtainedAt || Date.now() },
      null,
      2,
    );
    writeFileSync(path, body + "\n", { encoding: "utf8", mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

export function clearOpenRouterCreds(env: NodeJS.ProcessEnv): boolean {
  const path = credsPath(env);
  if (!path) return false;
  try {
    if (existsSync(path)) writeFileSync(path, JSON.stringify({}, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}


export interface PkceChallenge {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly method: "S256";
}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function createPkceChallenge(rand: (n: number) => Buffer = randomBytes): PkceChallenge {
  const codeVerifier = base64Url(rand(32));
  const codeChallenge = base64Url(createHash("sha256").update(codeVerifier).digest());
  return { codeVerifier, codeChallenge, method: "S256" };
}

export function buildAuthUrl(callbackUrl: string, challenge: PkceChallenge): string {
  const params = new URLSearchParams({
    callback_url: callbackUrl,
    code_challenge: challenge.codeChallenge,
    code_challenge_method: challenge.method,
  });
  return `${AUTH_BASE}?${params.toString()}`;
}

export const CALLBACK_PATH = "/callback";
export const DEFAULT_CALLBACK_PORT = 8976;

export function callbackUrlForPort(port: number = DEFAULT_CALLBACK_PORT, host = "localhost"): string {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    throw new RangeError(`porta callback non valida: ${port}`);
  }
  const url = new URL(`http://${host}:${p}`);
  url.pathname = CALLBACK_PATH;
  return url.toString().replace(/\/$/, "");
}

export function buildAuthUrlForPort(
  port: number,
  challenge: PkceChallenge,
  host = "localhost",
): string {
  return buildAuthUrl(callbackUrlForPort(port, host), challenge);
}

export interface ExchangeResult {
  readonly ok: boolean;
  readonly apiKey?: string;
  readonly error?: string;
}

export async function exchangeCodeForKey(
  code: string,
  codeVerifier: string,
  opts: { readonly signal?: AbortSignal; readonly fetchImpl?: typeof fetch } = {},
): Promise<ExchangeResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const trimmed = code.trim();
  if (!trimmed) return { ok: false, error: "code mancante" };
  try {
    const res = await doFetch(KEYS_EXCHANGE_URL, {
      method: "POST",
      signal: opts.signal,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        code: trimmed,
        code_verifier: codeVerifier,
        code_challenge_method: "S256",
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => res.statusText);
      return { ok: false, error: `scambio fallito (${res.status}): ${detail}` };
    }
    const json = (await res.json()) as Record<string, unknown>;
    const key = String(json["key"] ?? "").trim();
    if (!key) return { ok: false, error: "risposta priva di key" };
    return { ok: true, apiKey: key };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface OAuthFlow {
  readonly authUrl: string;
  readonly challenge: PkceChallenge;
  complete(code: string, opts?: { signal?: AbortSignal; fetchImpl?: typeof fetch }): Promise<ExchangeResult>;
}

export function startOAuthFlow(
  env: NodeJS.ProcessEnv,
  callbackUrl: string,
  opts: { readonly rand?: (n: number) => Buffer; readonly persist?: boolean } = {},
): OAuthFlow {
  const challenge = createPkceChallenge(opts.rand);
  const authUrl = buildAuthUrl(callbackUrl, challenge);
  const persist = opts.persist !== false;
  return {
    authUrl,
    challenge,
    async complete(code, callOpts = {}) {
      const result = await exchangeCodeForKey(code, challenge.codeVerifier, callOpts);
      if (result.ok && result.apiKey && persist) {
        writeOpenRouterCreds(env, { apiKey: result.apiKey, source: "oauth", obtainedAt: Date.now() });
      }
      return result;
    },
  };
}


export interface ValidationResult {
  readonly ok: boolean;
  readonly label?: string;
  readonly limitRemaining?: number | null;
  readonly usage?: number;
  readonly error?: string;
}

export async function validateApiKey(
  apiKey: string,
  opts: { readonly signal?: AbortSignal; readonly fetchImpl?: typeof fetch; readonly timeoutMs?: number } = {},
): Promise<ValidationResult> {
  const key = apiKey.trim();
  if (!key) return { ok: false, error: "API key mancante" };
  const doFetch = opts.fetchImpl ?? fetch;
  const signal = opts.signal ?? AbortSignal.timeout(opts.timeoutMs ?? 8000);
  try {
    const res = await doFetch(KEY_INFO_URL, {
      method: "GET",
      signal,
      headers: { authorization: `Bearer ${key}`, accept: "application/json" },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "API key non valida o non autorizzata" };
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => res.statusText);
      return { ok: false, error: `validazione fallita (${res.status}): ${detail}` };
    }
    const json = (await res.json()) as Record<string, unknown>;
    const data = (json["data"] as Record<string, unknown> | undefined) ?? json;
    const limitRaw = data["limit_remaining"];
    return {
      ok: true,
      label: typeof data["label"] === "string" ? (data["label"] as string) : undefined,
      limitRemaining: limitRaw === null || limitRaw === undefined ? null : Number(limitRaw),
      usage: data["usage"] !== undefined ? Number(data["usage"]) : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg };
  }
}

export function looksLikeApiKey(value: string): boolean {
  const v = value.trim();
  return /^sk-or-[A-Za-z0-9._-]{8,}$/.test(v);
}

export async function saveManualApiKey(
  env: NodeJS.ProcessEnv,
  apiKey: string,
  opts: { readonly validate?: boolean; readonly signal?: AbortSignal; readonly fetchImpl?: typeof fetch } = {},
): Promise<{ readonly saved: boolean; readonly validation?: ValidationResult; readonly error?: string }> {
  const key = apiKey.trim();
  if (!key) return { saved: false, error: "API key mancante" };
  if (opts.validate !== false) {
    const validation = await validateApiKey(key, { signal: opts.signal, fetchImpl: opts.fetchImpl });
    if (!validation.ok) return { saved: false, validation, error: validation.error };
    const saved = writeOpenRouterCreds(env, { apiKey: key, source: "manual", obtainedAt: Date.now() });
    return { saved, validation };
  }
  const saved = writeOpenRouterCreds(env, { apiKey: key, source: "manual", obtainedAt: Date.now() });
  return { saved };
}


const OPENROUTER_PROVIDER_ID = "openrouter";

const OPENROUTER_SCOPED_ENV = "TALOS_OPENROUTER_API_KEY";

export type OpenRouterAccessMethod = "env" | "saved" | "oauth" | "manual";

export interface OpenRouterAccess {
  readonly configured: boolean;
  readonly apiKey?: string;
  readonly method?: OpenRouterAccessMethod;
  readonly available: readonly OpenRouterAccessMethod[];
  readonly reason: string;
}

export function resolveOpenRouterAccess(env: NodeJS.ProcessEnv): OpenRouterAccess {
  const available: OpenRouterAccessMethod[] = [];

  const envKey = String(env["OPENROUTER_API_KEY"] ?? env[OPENROUTER_SCOPED_ENV] ?? "").trim();
  if (envKey) available.push("env");

  const savedKey = String(loadCredentials(env)[OPENROUTER_PROVIDER_ID]?.apiKey ?? "").trim();
  if (savedKey) available.push("saved");

  const fileCreds = readFileCredsOnly(env);
  if (fileCreds?.apiKey) available.push(fileCreds.source === "oauth" ? "oauth" : "manual");

  if (available.length === 0) {
    return {
      configured: false,
      available,
      reason: "nessuna fonte di credenziale OpenRouter (env, config salvato o login OAuth)",
    };
  }

  const method = available[0]!;
  const apiKey = method === "env" ? envKey : method === "saved" ? savedKey : fileCreds!.apiKey;
  const reason =
    available.length > 1
      ? `piu' fonti presenti (${available.join(", ")}); scelta "${method}" per precedenza`
      : `unica fonte: "${method}"`;
  return { configured: true, apiKey, method, available, reason };
}

function readFileCredsOnly(env: NodeJS.ProcessEnv): OpenRouterCreds | null {
  const path = credsPath(env);
  if (!path) return null;
  const json = readJson(path);
  if (!json) return null;
  const apiKey = String(json["apiKey"] ?? "").trim();
  if (!apiKey) return null;
  const source = json["source"] === "oauth" ? "oauth" : "manual";
  return { apiKey, source, obtainedAt: Number(json["obtainedAt"] ?? 0) };
}

export function openRouterApiKey(env: NodeJS.ProcessEnv): string | null {
  const access = resolveOpenRouterAccess(env);
  return access.configured ? access.apiKey ?? null : null;
}
