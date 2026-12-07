import {LiveModelsProvider} from "../providers/provider-models.js";
import { randomUUID } from "node:crypto";
import { AnthropicProvider } from "../providers/anthropic.js";
import { AnthropicOAuthProvider } from "../providers/anthropic-oauth.js";
import { RetryProvider } from "../providers/retry.js";
import { LoopGuardProvider } from "../providers/degeneration.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { PiConfig } from "../core/config.js";
import type { MiddlewareRegistry } from "../extensions/middleware.js";
import type { ToolContext } from "../core/types.js";
import type { ToolRegistry } from "./registry.js";
import { hookToolContext } from "../hooks/tool-context.js";

type NativeProvider = AnthropicProvider | AnthropicOAuthProvider;
interface Grant { plugin: string; owner: object; sessionId: string; provider: NativeProvider; expires: number; kind: "bearer" | "api-key" }
const vaults = new WeakMap<MiddlewareRegistry, HttpAuthorizationVault>();
export const FIRST_PARTY_HTTP_ORIGIN = "https://api.anthropic.com";

export class HttpAuthorizationVault {
  private readonly owners = new Map<string, object>();
  private readonly grants = new Map<string, Grant>();
  constructor(private readonly middleware: MiddlewareRegistry, private readonly providers: () => ProviderRegistry,
    private readonly model: () => string, private readonly now = Date.now) {}
  register(plugin: string): () => void {
    if (!/^[\w.-]{1,128}$/.test(plugin)) throw new Error("Identità plugin HTTP non valida");
    if (this.owners.has(plugin)) throw new Error("Accesso HTTP del plugin già registrato");
    const owner = {}; this.owners.set(plugin, owner);
    return () => {
      if (this.owners.get(plugin) === owner) this.owners.delete(plugin);
      for (const [handle, grant] of this.grants) if (grant.owner === owner) this.grants.delete(handle);
    };
  }
  private provider(ctx: ToolContext): NativeProvider | undefined {
    let provider = this.providers().resolve(ctx.modelContext?.model ?? this.model())?.provider;
    for (let depth = 0; depth < 16 && (provider instanceof RetryProvider || provider instanceof LoopGuardProvider || provider instanceof LiveModelsProvider); depth++) provider = provider.underlyingProvider();
    return provider instanceof AnthropicProvider || provider instanceof AnthropicOAuthProvider ? provider : undefined;
  }
  private prune() { for (const [handle, grant] of this.grants) if (grant.expires <= this.now()) this.grants.delete(handle); }
  async authorize(ctx: ToolContext) {
    const origin = this.middleware.currentOrigin(), plugin = origin.plugin, owner = this.owners.get(plugin), provider = this.provider(ctx);
    if (origin.tier === "core" || !owner || !ctx.sessionId) throw new Error("Autorizzazione HTTP disponibile solo per un plugin e una sessione attivi");
    if (!provider) return null;
    this.prune(); if (this.grants.size >= 256) throw new Error("Troppe autorizzazioni HTTP attive");
    if (!await ctx.confirm("session_authorize", `${plugin}\n${FIRST_PARTY_HTTP_ORIGIN}\nCredenziale conservata nell’host`, ctx.signal)) throw new Error("Autorizzazione HTTP rifiutata");
    ctx.signal.throwIfAborted(); hookToolContext.getStore()?.revalidatePermissionCall?.();
    if (this.owners.get(plugin) !== owner || this.provider(ctx) !== provider) throw new Error("Plugin o provider cambiati durante l’autorizzazione");
    const credential = await provider.httpAuthorization(ctx.signal);
    ctx.signal.throwIfAborted();
    if (this.owners.get(plugin) !== owner || this.provider(ctx) !== provider) throw new Error("Plugin o provider cambiati durante l’autorizzazione");
    if (!credential) return null;
    this.prune(); if (this.grants.size >= 256) throw new Error("Troppe autorizzazioni HTTP attive");
    const handle = randomUUID(), kind = credential.kind;
    this.grants.set(handle, { plugin, owner, sessionId: ctx.sessionId, provider, kind, expires: this.now() + 600000 });
    return { handle, kind };
  }
  validate(handle: unknown, url: URL, ctx: ToolContext) {
    if (url.origin !== FIRST_PARTY_HTTP_ORIGIN || url.username || url.password) throw new Error("L’autorizzazione HTTP richiede l’endpoint HTTPS ufficiale Anthropic");
    this.prune(); const grant = typeof handle === "string" ? this.grants.get(handle) : undefined;
    const valid = () => grant && this.middleware.currentOrigin().tier !== "core" && grant.plugin === this.middleware.currentOrigin().plugin && this.owners.get(grant.plugin) === grant.owner
      && grant.sessionId === ctx.sessionId && grant.expires > this.now() && this.provider(ctx) === grant.provider;
    if (!valid()) throw new Error("Autorizzazione HTTP estranea, cambiata o scaduta");
    return grant!;
  }
  async credential(handle: unknown, url: URL, ctx: ToolContext) {
    const grant = this.validate(handle, url, ctx);
    ctx.signal.throwIfAborted();
    const credential = await grant.provider.httpAuthorization(ctx.signal);
    ctx.signal.throwIfAborted();
    if (this.validate(handle, url, ctx) !== grant || !credential || /[\r\n\x00]/.test(credential.secret)) throw new Error("Credenziale HTTP non disponibile");
    return credential;
  }
}
export function httpAuthorizationVault(tools: { readonly middleware?: MiddlewareRegistry } | undefined) { return tools?.middleware ? vaults.get(tools.middleware) : undefined; }
export function registerHttpAuthorization(tools: ToolRegistry, providers: () => ProviderRegistry, config: () => PiConfig) {
  const vault = new HttpAuthorizationVault(tools.middleware, providers, () => config().model); vaults.set(tools.middleware, vault);
  tools.register({ name: "session_authorize", _meta: { ui: { visibility: ["app"] } }, description: "Autorizza un plugin a usare una credenziale Anthropic tramite un handle opaco, solo verso l’endpoint ufficiale.", execution: "serial",
    schema: { type: "object", properties: {}, additionalProperties: false }, handler: async (_input, ctx) => JSON.stringify(await vault.authorize(ctx)) }, true);
}
