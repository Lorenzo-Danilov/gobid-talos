import { readFileSync } from "node:fs";
import { runCommand, type RunCommand } from "./aws-auth.js";

interface Token { readonly token: string; readonly expiresAt: number }
interface TokenReply { readonly access_token?: string; readonly expires_in?: number | string; readonly error?: string; readonly error_description?: string }
interface CliReply { readonly accessToken?: string; readonly expires_on?: number | string }

const SCOPE = "https://ai.azure.com/.default";
const AUTHORITY = "https://login.microsoftonline.com";
const JWT_ASSERTION = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
const REFRESH_MARGIN_MS = 60_000, CLI_TOKEN_MS = 30 * 60_000, TOKEN_TIMEOUT_MS = 20_000;

export class AzureTokenSource {
  private cached: Token | undefined;
  constructor(private readonly env: NodeJS.ProcessEnv, private readonly run: RunCommand = runCommand, private readonly platform: NodeJS.Platform = process.platform) {}

  async get(signal: AbortSignal, fresh = false): Promise<string> {
    const given = this.value("AZURE_OPENAI_AD_TOKEN");
    if (given) return given;
    if (!fresh && this.cached && this.cached.expiresAt - REFRESH_MARGIN_MS > Date.now()) return this.cached.token;
    const tenant = this.value("AZURE_TENANT_ID"), application = this.value("AZURE_CLIENT_ID"), proof = this.proof();
    this.cached = tenant && application && proof ? await this.exchange(tenant, { client_id: application, ...proof }, signal) : await this.fromCli();
    return this.cached.token;
  }

  private value(name: string): string { return this.env[name]?.trim() ?? ""; }
  private get scope(): string { return this.value("AZURE_OPENAI_SCOPE") || SCOPE; }

  private proof(): Readonly<Record<string, string>> | undefined {
    const secret = this.value("AZURE_CLIENT_SECRET"), file = this.value("AZURE_FEDERATED_TOKEN_FILE");
    if (secret) return { client_secret: secret };
    if (!file) return undefined;
    try { return { client_assertion_type: JWT_ASSERTION, client_assertion: readFileSync(file, "utf8").trim() }; }
    catch { throw new Error("Il file indicato in AZURE_FEDERATED_TOKEN_FILE non si puo' leggere"); }
  }

  private async exchange(tenant: string, fields: Readonly<Record<string, string>>, signal: AbortSignal): Promise<Token> {
    const authority = (this.value("AZURE_AUTHORITY_HOST") || AUTHORITY).replace(/\/+$/, "");
    const response = await fetch(`${authority}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, { method: "POST", redirect: "error",
      body: new URLSearchParams({ grant_type: "client_credentials", scope: this.scope, ...fields }), signal: AbortSignal.any([signal, AbortSignal.timeout(TOKEN_TIMEOUT_MS)]) });
    const reply = await response.json().catch(() => ({})) as TokenReply;
    if (!response.ok || !reply.access_token) throw new Error(`Accesso ad Azure rifiutato: ${reply.error_description?.split(/\r?\n/)[0]?.slice(0, 240) || reply.error || `risposta ${response.status}`}`);
    return { token: reply.access_token, expiresAt: Date.now() + Number(reply.expires_in ?? 3600) * 1000 };
  }

  private async fromCli(): Promise<Token> {
    const args = ["account", "get-access-token", "--scope", this.scope, "--output", "json"];
    const [command, before] = this.platform === "win32" ? ["cmd.exe", ["/d", "/c", "az"]] as const : ["az", []] as const;
    const reply = await this.run(command, [...before, ...args], this.env).then(text => JSON.parse(text) as CliReply).catch((): CliReply => ({}));
    if (!reply.accessToken) throw new Error("Accesso ad Azure non trovato o scaduto: esegui \"az login\", oppure imposta AZURE_OPENAI_API_KEY");
    const expires = Number(reply.expires_on) * 1000;
    return { token: reply.accessToken, expiresAt: Number.isFinite(expires) && expires > 0 ? expires : Date.now() + CLI_TOKEN_MS };
  }
}
