import type { CompletionRequest, ModelTurn, Provider } from "../core/types.js";
import { AzureTokenSource } from "./azure-auth.js";
import { cachedModelCatalog } from "./models-dev.js";
import { OpenAICompatProvider } from "./openai-compat.js";

export const AZURE_ID = "azure";
const LABEL = "Azure OpenAI", KEY_HEADER = "api-key", API_PATH = "/openai/v1";
const MODELS = ["gpt-5.5", "gpt-5.4", "gpt-5.4-mini"];
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;
const REFUSED_ACCESS = /\b401\b/;

function writtenEndpoint(env: NodeJS.ProcessEnv, saved: string): string {
  const resource = (env["AZURE_OPENAI_RESOURCE_NAME"] || env["AZURE_RESOURCE_NAME"] || "").trim();
  return saved.trim() || env["AZURE_OPENAI_ENDPOINT"]?.trim() || (/^[a-z0-9][a-z0-9-]*$/i.test(resource) ? `https://${resource}.openai.azure.com` : "");
}

export function azureEndpoint(env: NodeJS.ProcessEnv, saved = ""): string | undefined {
  const given = writtenEndpoint(env, saved);
  if (!given) return undefined;
  let url: URL;
  try { url = new URL(given); } catch { throw new Error("AZURE_OPENAI_ENDPOINT non e' un indirizzo valido"); }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.test(url.hostname))) throw new Error("AZURE_OPENAI_ENDPOINT deve iniziare con https://");
  const path = url.pathname.replace(/\/+$/, "").replace(/\/openai(?:\/v1)?$/, "");
  return url.origin + path + API_PATH;
}

export function azureDeployments(env: NodeJS.ProcessEnv): readonly string[] {
  const own = (env["AZURE_OPENAI_DEPLOYMENTS"] || env["AZURE_OPENAI_DEPLOYMENT"] || env["AZURE_OPENAI_DEPLOYMENT_NAME"] || "").split(/[,;\s]+/).filter(Boolean);
  if (own.length) return [...new Set(own)];
  const known = cachedModelCatalog(env).list(AZURE_ID).filter(model => model.status !== "deprecated").map(model => model.id);
  return known.length ? known : MODELS;
}

export class AzureOpenAIProvider implements Provider {
  readonly id = AZURE_ID;
  readonly label = LABEL;
  constructor(private readonly endpoint: () => string, private readonly key: string, readonly models: readonly string[], private readonly tokens: AzureTokenSource, private readonly env: NodeJS.ProcessEnv = process.env) {}

  async complete(req: CompletionRequest): Promise<ModelTurn> {
    if (this.key) return this.api(this.key, { keyHeader: KEY_HEADER }).complete(req);
    const turn = await this.api(await this.tokens.get(req.signal)).complete(req);
    if (turn.stopReason !== "error" || !REFUSED_ACCESS.test(turn.text)) return turn;
    return this.api(await this.tokens.get(req.signal, true)).complete(req);
  }

  private api(secret: string, auth: { readonly keyHeader?: string } = {}): OpenAICompatProvider {
    return new OpenAICompatProvider(AZURE_ID, LABEL, this.endpoint(), secret, this.models, auth, "openai", this.env);
  }
}

export function azureProvider(env: NodeJS.ProcessEnv, saved: { readonly key?: string; readonly baseUrl?: string; readonly models?: readonly string[] } = {}): AzureOpenAIProvider | undefined {
  if (!writtenEndpoint(env, saved.baseUrl ?? "")) return undefined;
  const models = [...new Set([...azureDeployments(env), ...(saved.models ?? [])])];
  return new AzureOpenAIProvider(() => azureEndpoint(env, saved.baseUrl) ?? "", saved.key || env["AZURE_OPENAI_API_KEY"]?.trim() || "", models, new AzureTokenSource(env), env);
}
