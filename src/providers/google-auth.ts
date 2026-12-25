import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homeDirFromEnv } from "../core/env-paths.js";
import { runCommand, type RunCommand } from "./aws-auth.js";

interface AccountFile { readonly type?: string; readonly client_email?: string; readonly private_key?: string; readonly token_uri?: string; readonly client_id?: string; readonly client_secret?: string; readonly refresh_token?: string; readonly project_id?: string; readonly quota_project_id?: string }

const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const TOKEN_URI = "https://oauth2.googleapis.com/token";
const REFRESH_MARGIN_MS = 60_000, CLI_TOKEN_MS = 30 * 60_000, TOKEN_TIMEOUT_MS = 20_000;
const base64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

function accountFile(env: NodeJS.ProcessEnv): AccountFile {
  const path = env["GOOGLE_APPLICATION_CREDENTIALS"] || (process.platform === "win32" && env["APPDATA"] ? join(env["APPDATA"], "gcloud") : join(homeDirFromEnv(env), ".config", "gcloud")) + "/application_default_credentials.json";
  try { return JSON.parse(readFileSync(path, "utf8")) as AccountFile; } catch { return {}; }
}

export function googleProject(env: NodeJS.ProcessEnv): string | undefined {
  return env["ANTHROPIC_VERTEX_PROJECT_ID"] || env["GOOGLE_VERTEX_PROJECT"] || env["GOOGLE_CLOUD_PROJECT"] || accountFile(env).project_id || accountFile(env).quota_project_id;
}

function serviceAssertion(account: AccountFile, tokenUri: string): string {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64({ alg: "RS256", typ: "JWT" })}.${base64({ iss: account.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 })}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(account.private_key!, "base64url")}`;
}

export class GoogleTokenSource {
  private cached: { readonly token: string; readonly expiresAt: number } | undefined;
  constructor(private readonly env: NodeJS.ProcessEnv, private readonly run: RunCommand = runCommand) {}

  async get(signal: AbortSignal, fresh = false): Promise<string> {
    if (!fresh && this.cached && this.cached.expiresAt - REFRESH_MARGIN_MS > Date.now()) return this.cached.token;
    const account = accountFile(this.env), tokenUri = account.token_uri || TOKEN_URI;
    if (account.type === "service_account" && account.client_email && account.private_key)
      this.cached = await this.exchange(tokenUri, { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: serviceAssertion(account, tokenUri) }, signal);
    else if (account.type === "authorized_user" && account.refresh_token)
      this.cached = await this.exchange(tokenUri, { grant_type: "refresh_token", client_id: account.client_id ?? "", client_secret: account.client_secret ?? "", refresh_token: account.refresh_token }, signal);
    else this.cached = await this.fromCli();
    return this.cached.token;
  }

  private async exchange(uri: string, fields: Record<string, string>, signal: AbortSignal) {
    const response = await fetch(uri, { method: "POST", body: new URLSearchParams(fields), redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(TOKEN_TIMEOUT_MS)]) });
    const reply = response.ok ? await response.json() as { access_token?: string; expires_in?: number } : {};
    if (!reply.access_token) throw this.missing();
    return { token: reply.access_token, expiresAt: Date.now() + (reply.expires_in ?? 3600) * 1000 };
  }

  private async fromCli() {
    for (const args of [["auth", "application-default", "print-access-token"], ["auth", "print-access-token"]]) {
      const token = await this.run("gcloud", args, this.env).then(text => text.trim(), () => "");
      if (token) return { token, expiresAt: Date.now() + CLI_TOKEN_MS };
    }
    throw this.missing();
  }

  private missing(): Error {
    return new Error("Accesso a Google Cloud non trovato o scaduto: esegui \"gcloud auth application-default login\", oppure imposta GOOGLE_APPLICATION_CREDENTIALS");
  }
}
