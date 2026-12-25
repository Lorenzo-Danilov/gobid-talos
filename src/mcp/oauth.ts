import { createHash, randomBytes } from "node:crypto";
import { startCallbackServer } from "../providers/oauth-callback-server.js";
import { type McpConnectionConfig } from "./config.js";
import { credentialKey, readMcpCredential, writeMcpCredential, replaceMcpCredential, type McpCredential } from "./auth-store.js";
import { recordOrEmpty } from "../core/values.js";
import { acceptsClientMetadata, clientMetadataPorts, clientMetadataUrl } from "./client-metadata.js";

export class McpAuthRequired extends Error {
  constructor(readonly challenge = "", readonly status = 401) { super(status === 403 ? "MCP richiede ulteriori permessi: apri /mcp e autentica il server" : "Autenticazione richiesta: apri /mcp e autentica il server"); }
}
export interface McpOAuthUi {
  authorize(url: string, redirectUri: string, callback: Promise<string>, signal: AbortSignal): Promise<string>;
  confirm(issuer: string, scopes: string): Promise<boolean>;
}
export function secureOAuthUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.username || url.password || url.hash || url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
    throw new Error("Endpoint OAuth: richiesto HTTPS (HTTP consentito solo su loopback)");
  return url;
}
async function fetchJson(url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  secureOAuthUrl(url);
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(15000), ...(init.signal ? [init.signal] : [])]) });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`OAuth: HTTP ${response.status}`); }
  const reader = response.body?.getReader(); if (!reader) throw new Error("Risposta OAuth vuota");
  let text = "";
  const decoder = new TextDecoder();
  try { while (true) { const chunk = await reader.read(); if (chunk.done) break; text += decoder.decode(chunk.value, { stream: true }); if (text.length > 1024 * 1024) throw new Error("Risposta OAuth troppo grande"); } }
  finally { await reader.cancel(); }
  return recordOrEmpty(JSON.parse(text));
}
const attr = (challenge: string, key: string) => new RegExp(`(?:^|[,\\s])${key}="([^"\\r\\n]*)"`, "i").exec(challenge)?.[1];
interface Discovery { metadata: Record<string, unknown>; issuer: string; resource: string; scopes: string }
async function discover(config: McpConnectionConfig, challenge: string, signal: AbortSignal): Promise<Discovery> {
  const endpoint = secureOAuthUrl(config.url!); endpoint.hash = "";
  const resource = endpoint.href.replace(/\/$/, "");
  let protectedResource: Record<string, unknown> = {};
  if (!config.oauth?.authServerMetadataUrl) {
    const hint = attr(challenge, "resource_metadata");
    for (const location of hint ? [hint] : [`${endpoint.origin}/.well-known/oauth-protected-resource${endpoint.pathname === "/" ? "" : endpoint.pathname}`, `${endpoint.origin}/.well-known/oauth-protected-resource`]) {
      try { protectedResource = await fetchJson(location, { signal }); break; } catch (error) { signal.throwIfAborted(); if (hint) throw error; }
    }
    if (protectedResource["resource"] && String(protectedResource["resource"]).replace(/\/$/, "") !== resource) throw new Error("OAuth: resource metadata non corrisponde al server MCP");
  }
  const issuers = protectedResource["authorization_servers"];
  const issuer = secureOAuthUrl(Array.isArray(issuers) && typeof issuers[0] === "string" ? issuers[0] : endpoint.origin).href.replace(/\/$/, "");
  const base = new URL(issuer), suffix = base.pathname === "/" ? "" : base.pathname;
  const locations = config.oauth?.authServerMetadataUrl ? [config.oauth.authServerMetadataUrl] : [
    `${base.origin}/.well-known/oauth-authorization-server${suffix}`, `${base.origin}/.well-known/openid-configuration${suffix}`, `${issuer}/.well-known/openid-configuration`];
  let metadata: Record<string, unknown> | undefined;
  for (const location of [...new Set(locations)]) {
    try {
      const candidate = await fetchJson(location, { signal });
      if (typeof candidate["authorization_endpoint"] !== "string" || typeof candidate["token_endpoint"] !== "string") throw new Error("Metadata OAuth non valide");
      metadata = candidate; break;
    } catch (error) { signal.throwIfAborted(); if (config.oauth?.authServerMetadataUrl) throw error; }
  }
  if (!metadata || typeof metadata["authorization_endpoint"] !== "string" || typeof metadata["token_endpoint"] !== "string") throw new Error("Metadata OAuth non disponibili; configura oauth.authServerMetadataUrl");
  const actualIssuer = typeof metadata["issuer"] === "string" ? secureOAuthUrl(metadata["issuer"]).href.replace(/\/$/, "") : issuer;
  if (!config.oauth?.authServerMetadataUrl && actualIssuer !== issuer) throw new Error("OAuth issuer non corrispondente");
  for (const key of ["authorization_endpoint", "token_endpoint", "registration_endpoint", "revocation_endpoint"]) if (metadata[key]) secureOAuthUrl(String(metadata[key]));
  if (Array.isArray(metadata["code_challenge_methods_supported"]) && !metadata["code_challenge_methods_supported"].includes("S256")) throw new Error("Il server OAuth non supporta PKCE S256");
  const requested = config.oauth?.scopes ?? attr(challenge, "scope") ?? (Array.isArray(protectedResource["scopes_supported"]) ? protectedResource["scopes_supported"].join(" ") : config.oauth?.authServerMetadataUrl && Array.isArray(metadata["scopes_supported"]) ? metadata["scopes_supported"].join(" ") : "");
  const scopes = [...new Set([...requested.split(/\s+/).filter(Boolean), ...(Array.isArray(metadata["scopes_supported"]) && metadata["scopes_supported"].includes("offline_access") ? ["offline_access"] : [])])].join(" ");
  return { metadata, issuer: actualIssuer, resource, scopes };
}
interface ClientChoice { readonly port: number; readonly clientId?: string; readonly clientSecret?: string; readonly tokenAuthMethod?: string }
type Callback = Awaited<ReturnType<typeof startCallbackServer>>;
async function openCallback(choices: readonly ClientChoice[], expectedState: string): Promise<{ callback: Callback; choice: ClientChoice }> {
  let failure: unknown;
  for (const choice of choices) {
    try { return { callback: await startCallbackServer({ port: choice.port, host: "127.0.0.1", expectedState }), choice }; }
    catch (error) { failure = error; }
  }
  throw failure;
}
function tokenRequest(credential: McpCredential, params: URLSearchParams, signal?: AbortSignal): Promise<Record<string, unknown>> {
  params.set("client_id", credential.clientId); params.set("resource", credential.resource);
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (credential.clientSecret) {
    if (credential.tokenAuthMethod === "client_secret_basic") headers["Authorization"] = `Basic ${Buffer.from(`${encodeURIComponent(credential.clientId)}:${encodeURIComponent(credential.clientSecret)}`).toString("base64")}`;
    else params.set("client_secret", credential.clientSecret);
  }
  return fetchJson(credential.tokenEndpoint, { method: "POST", headers, body: params.toString(), signal });
}
function applyTokenReply(base: McpCredential, reply: Record<string, unknown>): McpCredential {
  if (typeof reply["access_token"] !== "string" || !reply["access_token"] || String(reply["token_type"]).toLowerCase() !== "bearer") throw new Error("Token OAuth non valido o non Bearer");
  const seconds = Number(reply["expires_in"]);
  if (reply["expires_in"] !== undefined && (!Number.isFinite(seconds) || seconds < 0)) throw new Error("Scadenza del token OAuth non valida");
  return { ...base, accessToken: reply["access_token"], refreshToken: typeof reply["refresh_token"] === "string" ? reply["refresh_token"] : base.refreshToken,
    expiresAt: reply["expires_in"] !== undefined ? Date.now() + seconds * 1000 : undefined,
    scope: typeof reply["scope"] === "string" ? reply["scope"] : base.scope };
}
export class McpOAuth {
  private refreshing?: Promise<string | undefined>;
  readonly key: string;
  constructor(private readonly name: string, private readonly config: McpConnectionConfig, private readonly env: NodeJS.ProcessEnv) { this.key = credentialKey(name, config); }
  async accessToken(signal?: AbortSignal, force = false): Promise<string | undefined> {
    const credential = readMcpCredential(this.env, this.key);
    if (!credential || credential.resource !== this.config.url!.replace(/\/$/, "")) return;
    if (!force && credential.accessToken && (!credential.expiresAt || credential.expiresAt > Date.now() + 30000)) return credential.accessToken;
    if (!credential.refreshToken) return;
    if (!this.refreshing) this.refreshing = (async () => {
      try { const reply = await tokenRequest(credential, new URLSearchParams({ grant_type: "refresh_token", refresh_token: credential.refreshToken! }), signal);
        const next = applyTokenReply(credential, reply);
        if (!replaceMcpCredential(this.env, this.key, credential, next)) throw new McpAuthRequired();
        return next.accessToken;
      } catch (error) { signal?.throwIfAborted(); throw new McpAuthRequired(); }
      finally { this.refreshing = undefined; }
    })();
    return this.refreshing;
  }
  setClientSecret(secret: string): void {
    if (!this.config.oauth?.clientId) throw new Error("Configura prima oauth.clientId");
    const old = readMcpCredential(this.env, this.key);
    writeMcpCredential(this.env, this.key, { ...old, resource: this.config.url!.replace(/\/$/, ""), clientId: this.config.oauth.clientId,
      clientSecret: secret, issuer: old?.issuer ?? "", tokenEndpoint: old?.tokenEndpoint ?? "", redirectUri: old?.redirectUri ?? "" });
  }
  private async clientChoices({ metadata, issuer }: Discovery, signal: AbortSignal): Promise<readonly ClientChoice[]> {
    const oauth = this.config.oauth, stored = readMcpCredential(this.env, this.key);
    const priorPort = stored?.issuer === issuer && stored.redirectUri ? Number(new URL(stored.redirectUri).port) : 0;
    const known = { clientSecret: stored?.clientSecret, tokenAuthMethod: stored?.tokenAuthMethod };
    if (oauth?.clientId) {
      if (/^https?:/i.test(oauth.clientId)) clientMetadataUrl(oauth.clientId);
      return [{ ...known, clientId: oauth.clientId, port: oauth.callbackPort ?? priorPort }];
    }
    const address = oauth?.clientMetadataUrl ?? this.env["TALOS_MCP_CLIENT_METADATA_URL"]?.trim();
    if (address) clientMetadataUrl(address);
    const reusable = stored?.issuer === issuer && (!priorPort || !oauth?.callbackPort || oauth.callbackPort === priorPort)
      && (!/^https:/i.test(stored.clientId) || stored.clientId === address && acceptsClientMetadata(metadata));
    const ports = address && acceptsClientMetadata(metadata) ? await this.documentPorts(address, signal) : [];
    const choices: readonly ClientChoice[] = [
      ...(reusable ? [{ ...known, clientId: stored.clientId, port: oauth?.callbackPort ?? priorPort }] : []),
      ...ports.filter(port => !oauth?.callbackPort || oauth.callbackPort === port).map(port => ({ clientId: address!, tokenAuthMethod: "none", port })),
      ...(typeof metadata["registration_endpoint"] === "string" ? [{ port: oauth?.callbackPort ?? 0 }] : []),
    ];
    if (choices.length) return choices;
    throw new Error(address && acceptsClientMetadata(metadata)
      ? "Documento client OAuth non raggiungibile o non valido: controlla oauth.clientMetadataUrl, oppure configura oauth.clientId"
      : "Server senza registrazione dinamica: configura oauth.clientId (anche URL di un Client ID Metadata Document registrato)");
  }
  private async documentPorts(address: string, signal: AbortSignal): Promise<readonly number[]> {
    try { return clientMetadataPorts(await fetchJson(address, { signal, headers: { Accept: "application/json" } }), address); }
    catch { signal.throwIfAborted(); return []; }
  }
  async login(ui: McpOAuthUi, signal: AbortSignal, challenge = ""): Promise<void> {
    const discovery = await discover(this.config, challenge, signal), { metadata, resource, issuer, scopes } = discovery;
    if (!await ui.confirm(issuer, scopes)) throw new Error("Accesso OAuth annullato");
    const state = randomBytes(32).toString("base64url"), verifier = randomBytes(48).toString("base64url");
    const { callback, choice } = await openCallback(await this.clientChoices(discovery, signal), state);
    const redirectUri = callback.redirectUri.replace("127.0.0.1", "localhost");
    try {
      let { clientId, clientSecret, tokenAuthMethod } = choice;
      if (!clientId) {
        const registered = await fetchJson(String(metadata["registration_endpoint"]), { method: "POST", signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ client_name: "GobidGroup Talos", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", application_type: "native" }) });
        if (typeof registered["client_id"] !== "string") throw new Error("Registrazione OAuth senza client_id");
        clientId = registered["client_id"]; clientSecret = typeof registered["client_secret"] === "string" ? registered["client_secret"] : undefined;
        tokenAuthMethod = String(registered["token_endpoint_auth_method"] ?? "none");
        if (!["none", "client_secret_post", "client_secret_basic"].includes(tokenAuthMethod)) throw new Error("Metodo di autenticazione del client OAuth non supportato");
      } else if (clientSecret && !tokenAuthMethod) {
        tokenAuthMethod = Array.isArray(metadata["token_endpoint_auth_methods_supported"]) && metadata["token_endpoint_auth_methods_supported"].includes("client_secret_basic") ? "client_secret_basic" : "client_secret_post";
      }
      const authorize = secureOAuthUrl(String(metadata["authorization_endpoint"]));
      for (const [key, value] of Object.entries({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource, ...(scopes ? { scope: scopes } : {}) })) authorize.searchParams.set(key, value);
      const waiter = new AbortController(), bound = AbortSignal.any([signal, waiter.signal, AbortSignal.timeout(180000)]);
      const automatic = callback.waitForCode({ signal: bound }).then(result => {
        if (result.error || !result.code || result.state !== state) throw new Error("Autorizzazione OAuth negata o callback non valido");
        const url = new URL(redirectUri); url.searchParams.set("code", result.code); url.searchParams.set("state", state); return url.href;
      });
      let pasted: string;
      try { pasted = await ui.authorize(authorize.href, redirectUri, automatic, bound); }
      finally { waiter.abort(); await automatic.catch(() => undefined); }
      let code = "";
      if (/^https?:/.test(pasted)) {
        const url = new URL(pasted), expected = new URL(redirectUri);
        if (url.origin !== expected.origin || url.pathname !== expected.pathname || url.searchParams.get("state") !== state || url.searchParams.has("error")) throw new Error("Callback OAuth non valido: URL o state non corrispondente");
        code = url.searchParams.get("code") ?? "";
      } else throw new Error("Incolla l'intero URL di callback OAuth, incluso state");
      if (!code) throw new Error("Codice OAuth mancante");
      const base: McpCredential = { resource, issuer, tokenEndpoint: String(metadata["token_endpoint"]),
        ...(typeof metadata["revocation_endpoint"] === "string" ? { revocationEndpoint: metadata["revocation_endpoint"] } : {}), clientId, clientSecret, tokenAuthMethod, redirectUri, scope: scopes };
      const reply = await tokenRequest(base, new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }), signal);
      signal.throwIfAborted(); writeMcpCredential(this.env, this.key, applyTokenReply(base, reply));
    } finally { await callback.close(); }
  }
  async logout(signal?: AbortSignal): Promise<void> {
    const credential = readMcpCredential(this.env, this.key);
    writeMcpCredential(this.env, this.key, null);
    if (!credential?.revocationEndpoint || !credential.accessToken && !credential.refreshToken) return;
    const body = new URLSearchParams({ token: credential.refreshToken ?? credential.accessToken!, client_id: credential.clientId });
    if (credential.clientSecret) body.set("client_secret", credential.clientSecret);
    secureOAuthUrl(credential.revocationEndpoint);
    const reply = await fetch(credential.revocationEndpoint, { method: "POST", redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]), headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    await reply.body?.cancel(); if (!reply.ok) throw new Error("Credenziali locali rimosse; revoca remota non riuscita");
  }
}
