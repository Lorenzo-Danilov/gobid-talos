import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";


export interface OAuthCreds {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  accountId?: string;
}

function numericEpoch(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== "string" || !value.trim()) return 0;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
}

export function jwtExpiresAt(token: string): number {
  const payload = String(token || "").split(".")[1];
  if (!payload) return 0;
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const parsed = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<string, unknown>;
    const seconds = numericEpoch(parsed["exp"]);
    return seconds > 0 ? seconds * 1000 : 0;
  } catch {
    return 0;
  }
}

function claudeFile(env: NodeJS.ProcessEnv): string {
  const dir = env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude");
  return join(dir, ".credentials.json");
}

function codexFile(env: NodeJS.ProcessEnv): string {
  const dir = env["CODEX_HOME"] || join(homedir(), ".codex");
  return join(dir, "auth.json");
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null;
    const data = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return typeof data === "object" && data !== null
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function readClaudeCreds(env: NodeJS.ProcessEnv): OAuthCreds | null {
  const direct = String(env["CLAUDE_CODE_OAUTH_TOKEN"] ?? "").replace(/\s+/g, "");
  if (direct) return { accessToken: direct, refreshToken: "", expiresAt: 0 };
  const json = readJson(claudeFile(env));
  const o = json?.["claudeAiOauth"] as Record<string, unknown> | undefined;
  if (!o) return null;
  const accessToken = String(o["accessToken"] ?? "");
  if (!accessToken) return null;
  return {
    accessToken,
    refreshToken: String(o["refreshToken"] ?? ""),
    expiresAt: Number(o["expiresAt"] ?? 0),
  };
}

export function readCodexCreds(env: NodeJS.ProcessEnv): OAuthCreds | null {
  const json = readJson(codexFile(env));
  const authMode = String(json?.["auth_mode"] ?? "").trim().toLowerCase().replace(/[_\s-]+/g, "");
  if (authMode && authMode !== "chatgpt" && authMode !== "chatgptauthtokens") return null;
  const t = json?.["tokens"] as Record<string, unknown> | undefined;
  if (!t) return null;
  const accessToken = String(t["access_token"] ?? "");
  if (!accessToken) return null;
  return {
    accessToken,
    refreshToken: String(t["refresh_token"] ?? ""),
    expiresAt: numericEpoch(json?.["expires_at"]) || jwtExpiresAt(accessToken),
    accountId: String(t["account_id"] ?? "") || undefined,
  };
}

export function writeClaudeCreds(env: NodeJS.ProcessEnv, creds: OAuthCreds): void {
  try {
    const path = claudeFile(env);
    const json = readJson(path) ?? {};
    json["claudeAiOauth"] = {
      ...(json["claudeAiOauth"] as object | undefined),
      accessToken: creds.accessToken,
      refreshToken: creds.refreshToken,
      expiresAt: creds.expiresAt,
    };
    writeFileSync(path, JSON.stringify(json, null, 2), "utf8");
  } catch {
  }
}

export function writeCodexCreds(env: NodeJS.ProcessEnv, creds: OAuthCreds): void {
  try {
    const path = codexFile(env);
    const json = readJson(path) ?? {};
    const prev = (json["tokens"] as Record<string, unknown> | undefined) ?? {};
    json["auth_mode"] = "chatgpt";
    json["tokens"] = {
      ...prev,
      access_token: creds.accessToken,
      refresh_token: creds.refreshToken,
      account_id: creds.accountId ?? prev["account_id"],
    };
    json["last_refresh"] = new Date().toISOString();
    json["expires_at"] = creds.expiresAt;
    writeFileSync(path, JSON.stringify(json, null, 2), "utf8");
  } catch {
  }
}

export function isExpired(creds: OAuthCreds, now: number): boolean {
  return creds.expiresAt > 0 && creds.expiresAt - 60_000 <= now;
}
