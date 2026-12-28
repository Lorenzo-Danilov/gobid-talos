import {LiveModelsProvider,awaitModelDiscovery} from "./provider-models.js";
import type { RunBudget } from "../core/run-budget.js";
import { managedPolicy, permittedModel } from "../core/managed-policy.js";
import { withEffortCap } from "./effort-cap.js";
import { loadCustomProviders } from "../core/custom-providers.js";
import type { Provider } from "../core/types.js";
import { AnthropicProvider } from "./anthropic.js";
import { BEDROCK_ID, bedrockCloud, ClaudeCloudProvider, usesBedrock, usesVertex, VERTEX_ID, vertexCloud, type ClaudeCloud } from "./anthropic-cloud.js";
import { BEDROCK_CHAT_ID, bedrockChat, VERTEX_GEMINI_ID, vertexGemini } from "./cloud-chat.js";
import { AnthropicOAuthProvider } from "./anthropic-oauth.js";
import { OpenAIOAuthProvider } from "./openai-oauth.js";
import { OpenAICompatProvider } from "./openai-compat.js";
import { AZURE_ID, azureProvider } from "./azure-openai.js";
import { readClaudeCreds, readCodexCreds } from "./oauth-store.js";
import { GeminiOAuthProvider, readGeminiCreds } from "./gemini-oauth.js";
import { cachedCliModels } from "./cli-models.js";
import { readOpenRouterCreds } from "./openrouter-auth.js";
import { LOCAL_PROVIDER_IDS, PROVIDER_CATALOG } from "./catalog.js";
import { commandKey, CommandKeyProvider } from "./key-command.js";
import { aliasedModel, sentModel } from "./model-settings.js";
import { filledBaseUrl, HOSTED_PROVIDERS } from "./hosted-providers.js";
import { retryConfigFromEnv, withRetry } from "./retry.js";
import { withLoopGuard,LoopGuardProvider } from "./degeneration.js";

export interface Resolved {
  readonly provider: Provider;
  readonly modelId: string;
}

export interface ParsedModelId {
  readonly provider?: string;
  readonly vendor?: string;
  readonly model: string;
  readonly modelId?: string;
}

export function parseModelId(model: string): ParsedModelId {
  const raw = typeof model === "string" ? model.trim() : "";
  const segments = raw.split("/").map((s) => s.trim()).filter(Boolean);
  if (segments.length <= 1) {
    return { model: segments[0] ?? "" };
  }
  const provider = segments[0]!;
  const lastModel = segments[segments.length - 1]!;
  const modelId = segments.slice(1).join("/");
  if (segments.length === 2) {
    return { provider, model: lastModel, modelId };
  }
  const vendor = segments[1]!;
  return { provider, vendor, model: lastModel, modelId };
}

export class ProviderRegistry {
  private readonly providers = new Map<string, Provider>();

  constructor(private readonly permits: (model: string) => boolean = () => true, readonly budget?: RunBudget, private readonly env: NodeJS.ProcessEnv = {}) {}

  private permitted(provider: Provider, modelId: string): boolean {
    return [modelId, sentModel(provider.id, modelId, this.env)].every(name => this.permits(`${provider.id}/${name}`));
  }

  register(provider: Provider): void {
    const current=provider instanceof LoopGuardProvider&&provider.underlyingProvider() instanceof LiveModelsProvider;
    const governed=!current&&managedPolicy(this.env).maxEffort!==undefined?withEffortCap(provider,()=>managedPolicy(this.env).maxEffort):provider;
    this.providers.set(provider.id,current?provider:withLoopGuard(governed.listModels?new LiveModelsProvider(governed):governed));
  }

  async refreshModels(options:{signal?:AbortSignal;force?:boolean;localOnly?:boolean}={}):Promise<void>{
    const signal=options.signal??AbortSignal.timeout(20000);
    await awaitModelDiscovery(Promise.allSettled(this.list().filter(provider=>!options.localOnly||LOCAL_PROVIDER_IDS.has(provider.id)).map(provider=>Promise.resolve().then(()=>provider.listModels?.(signal,{force:options.force})))),signal);
    signal.throwIfAborted();
  }

  remove(id: string): boolean {
    return this.providers.delete(id);
  }

  get(id: string): Provider | undefined {
    return this.providers.get(id);
  }

  list(): readonly Provider[] {
    return [...this.providers.values()];
  }

  has(): boolean {
    return this.providers.size > 0;
  }

  resolve(model: string): Resolved | null {
    const found = this.find(model);
    return found && this.budget ? { ...found, provider: this.budget.meter(found.provider) } : found;
  }

  private find(model: string): Resolved | null {
    const renamed = aliasedModel(model, this.env);
    if (renamed) return this.find(renamed);
    const parsed = parseModelId(model);
    const permitted = (provider: Provider, modelId: string): boolean => this.permitted(provider, modelId);
    if (parsed.provider && parsed.modelId) {
      const provider = this.providers.get(parsed.provider);
      if (provider) return permitted(provider, parsed.modelId) ? { provider, modelId: parsed.modelId } : null;
    }
    for (const p of this.providers.values()) {
      if (p.models.includes(model) && permitted(p, model)) return { provider: p, modelId: model };
      if (p.models.includes(parsed.model) && permitted(p, parsed.model)) return { provider: p, modelId: parsed.model };
    }
    if (/^(opus|sonnet|haiku)$/.test(model)) {
      for (const provider of this.providers.values()) {
        const candidates = provider.models.filter(name => new RegExp(`(?:^|/)claude-${model}(?:-|$)`).test(name) && permitted(provider, name))
          .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
        if (candidates[0]) return { provider, modelId: candidates[0] };
      }
    }
    return null;
  }

  firstAvailableModel(): string | null {
    const priority = ["claude-code", "anthropic", "openai", "openrouter"];
    const shared = new Set(HOSTED_PROVIDERS.filter(spec => spec.sharedKey).map(spec => spec.id));
    const rank = (id: string): number => shared.has(id) ? priority.length + 2 : LOCAL_PROVIDER_IDS.has(id) ? priority.length + 1 : priority.includes(id) ? priority.indexOf(id) : priority.length;
    const ordered = [...this.providers.values()].sort((a, b) => rank(a.id) - rank(b.id));
    for (const p of ordered) {
      const first = p.models.find(model => this.permitted(p, model));
      if (first) return `${p.id}/${first}`;
    }
    return null;
  }
}

export function resolveStartupModel(
  registry: ProviderRegistry,
  desired: string,
): { readonly model: string; readonly fellBack: boolean } {
  if (desired && registry.resolve(desired)) return { model: desired, fellBack: false };
  const fallback = registry.firstAvailableModel();
  if (fallback) return { model: fallback, fellBack: true };
  return { model: desired, fellBack: false };
}

function localBase(env: NodeJS.ProcessEnv, envName: string, fallback: string): string {
  const raw = String(env[envName] ?? "").trim();
  if (!raw) return fallback;
  return /\/v\d+\/?$/.test(raw) ? raw.replace(/\/$/, "") : `${raw.replace(/\/$/, "")}/v1`;
}

function providerEnvKey(env: NodeJS.ProcessEnv, id: string): string {
  const norm = id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  return String(env[`TALOS_${norm}_API_KEY`] ?? "").trim();
}
export function providerEnvKeys(env: NodeJS.ProcessEnv, id: string): string[] {
  const norm = id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const primary = providerEnvKey(env, id);
  const raw = String(env[`TALOS_${norm}_API_KEYS`] ?? "").trim();
  let values: string[] = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) values = parsed.map((item) => String(item ?? "").trim()).filter(Boolean);
    } catch {
      values = raw.split(/[\r\n,;]+/).map((item) => item.trim()).filter(Boolean);
    }
  }
  return [...new Set([primary, ...values].filter(Boolean))];
}
function providerEnvBaseUrl(env: NodeJS.ProcessEnv, id: string): string {
  const norm = id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  return String(env[`TALOS_${norm}_BASE_URL`] ?? "").trim();
}

export function proxyUrl(env: NodeJS.ProcessEnv): string | undefined {
  const v = String(env["TALOS_HTTP_PROXY"] ?? env["HTTPS_PROXY"] ?? env["HTTP_PROXY"] ?? "").trim();
  return v || undefined;
}

export function parseCustomModels(env: NodeJS.ProcessEnv): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const pair of String(env["TALOS_CUSTOM_MODELS"] ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const sep = pair.indexOf(":");
    if (sep <= 0) continue;
    const provider = pair.slice(0, sep).trim();
    const model = pair.slice(sep + 1).trim();
    if (!model) continue;
    out.set(provider, [...(out.get(provider) ?? []), model]);
  }
  return out;
}

export interface RegistryOptions {
  readonly detectOAuth?: boolean;
  readonly budget?: RunBudget;
}

export function defaultRegistry(
  env: NodeJS.ProcessEnv,
  opts: RegistryOptions = {},
): ProviderRegistry {
  const reg = new ProviderRegistry(model => permittedModel(env, model), opts.budget, env);
  const customModels = parseCustomModels(env);
  const retry = retryConfigFromEnv(env);
  const add = (p: Provider): void => reg.register(withRetry(p, retry));
  const addKeyed = (id: string, build: (key: string) => Provider): boolean => {
    const source = commandKey(env, id);
    if (source) add(new CommandKeyProvider(source, build));
    return Boolean(source);
  };
  for (const spec of PROVIDER_CATALOG) {
    const extraModels = customModels.get(spec.id) ?? [];
    if (spec.kind === "anthropic") {
      const key = providerEnvKey(env, spec.id) || String(env[spec.envKey] ?? "").trim();
      const gateway = String(env["TALOS_ANTHROPIC_BASE_URL"] ?? "").trim(), token = gateway ? String(env["TALOS_ANTHROPIC_AUTH_TOKEN"] ?? env["ANTHROPIC_AUTH_TOKEN"] ?? "").trim() : "";
      if (token) { add(new AnthropicProvider(token, gateway, true)); continue; }
      const connect = (secret: string): Provider => new AnthropicProvider(secret, gateway || undefined);
      if (!addKeyed(spec.id, connect) && key) add(connect(key));
      continue;
    }
    const baseUrl = providerEnvBaseUrl(env, spec.id)
      || (spec.baseUrlEnv ? localBase(env, spec.baseUrlEnv, spec.defaultBaseUrl ?? "") : filledBaseUrl(spec.baseUrl ?? "", env));
    if (!baseUrl) continue;
    const connect = (secret: string | readonly string[]): Provider => new OpenAICompatProvider(spec.id, spec.label, baseUrl, secret, [...spec.models, ...extraModels], {}, "compatible", env);
    if (addKeyed(spec.id, connect)) continue;
    const scopedKeys = providerEnvKeys(env, spec.id);
    const scopedKey = scopedKeys[0] ?? "";
    let key = scopedKey || (spec.envKey ? String(env[spec.envKey] ?? "").trim() : "");
    if (!key && spec.id === "openrouter" && env["TALOS_NO_GLOBAL_CONFIG"] !== "1") {
      key = readOpenRouterCreds(env)?.apiKey ?? "";
    }
    if (spec.envKey && !key) continue;
    const keyInput = spec.id === "openrouter" && scopedKeys.length > 1 ? scopedKeys : key;
    add(connect(keyInput));
  }
  const cloud = (service: ClaudeCloud): void => add(new ClaudeCloudProvider(service, env, customModels.get(service.id)));
  if (usesBedrock(env)) {
    cloud(bedrockCloud(env, providerEnvBaseUrl(env, BEDROCK_ID)));
    add(bedrockChat(env, providerEnvBaseUrl(env, BEDROCK_CHAT_ID), customModels.get(BEDROCK_CHAT_ID)));
  }
  if (usesVertex(env)) {
    cloud(vertexCloud(env, providerEnvBaseUrl(env, VERTEX_ID)));
    add(vertexGemini(env, providerEnvBaseUrl(env, VERTEX_GEMINI_ID), customModels.get(VERTEX_GEMINI_ID)));
  }
  const azure = azureProvider(env, { key: providerEnvKey(env, AZURE_ID), baseUrl: providerEnvBaseUrl(env, AZURE_ID), models: customModels.get(AZURE_ID) });
  if (azure) add(azure);
  for (const provider of loadCustomProviders(env)) {
    const connect = (secret: string): Provider => new OpenAICompatProvider(provider.id, provider.label, providerEnvBaseUrl(env, provider.id) || provider.baseUrl,
      secret, provider.models, { keyHeader: provider.keyHeader, headers: provider.headers }, "compatible", env);
    if (!addKeyed(provider.id, connect)) add(connect(providerEnvKey(env, provider.id) || provider.apiKey));
  }
  if (opts.detectOAuth !== false) {
    const claude = readClaudeCreds(env);
    if (claude) add(new AnthropicOAuthProvider(claude, env, undefined, cachedCliModels("claude", env,{allowStale:true})));
    if (env["TALOS_DISABLE_GEMINI_OAUTH"] !== "1") {
      const gemini = readGeminiCreds(env);
      if (gemini) add(new GeminiOAuthProvider(gemini, env));
    }
    if (env["TALOS_DISABLE_CHATGPT_OAUTH"] !== "1") {
      const codex = readCodexCreds(env);
      if (codex) add(new OpenAIOAuthProvider(codex, env, undefined, cachedCliModels("codex", env,{allowStale:true})));
    }
  }
  return reg;
}
