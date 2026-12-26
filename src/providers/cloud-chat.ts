import type { CompletionRequest, ModelTurn, Provider } from "../core/types.js";
import { AwsCredentialSource, awsRegion, signAwsRequest } from "./aws-auth.js";
import { regionPrefixes, vertexRoot } from "./anthropic-cloud.js";
import { GoogleTokenSource, googleProject } from "./google-auth.js";
import { cachedModelCatalog } from "./models-dev.js";
import { OpenAICompatProvider, type CompatConnection, type SignedRequest } from "./openai-compat.js";

export const VERTEX_GEMINI_ID = "google-vertex", BEDROCK_CHAT_ID = "amazon-bedrock-chat";
const GEMINI_MODELS = ["gemini-3.5-flash", "gemini-3.8-flash"];
const BEDROCK_CHAT_MODELS = ["openai.gpt-oss-120b-1:0", "openai.gpt-oss-20b-1:0"];
const BEDROCK_CHAT_VENDORS = /^(?:openai\.gpt-|deepseek\.v3|google\.gemma-4|minimax\.minimax-m2|mistral\.(?:magistral|mistral-large-3)|moonshotai\.kimi-k|nvidia\.nemotron|qwen\.qwen3|xai\.grok|amazon\.ergo|zai\.glm)/;
const PROFILE_ONLY = /^openai\.gpt-\d/;
const REFUSED = new Set([401, 403]);

type Authorize = (url: string, init: SignedRequest, fresh: boolean) => Promise<Record<string, string>>;

function authorized(authorize: Authorize): NonNullable<CompatConnection["send"]> {
  return async (url, init) => {
    const attempt = async (fresh: boolean): Promise<Response> => fetch(url, { ...init, redirect: "error", headers: await authorize(url, init, fresh) });
    const first = await attempt(false);
    if (!REFUSED.has(first.status)) return first;
    await first.body?.cancel();
    return attempt(true);
  };
}

function listed(env: NodeJS.ProcessEnv, provider: string): readonly string[] {
  return cachedModelCatalog(env).list(provider).filter(model => model.status !== "deprecated" && model.toolCall !== false).map(model => model.id);
}

export function bedrockChatModels(env: NodeJS.ProcessEnv): readonly string[] {
  const prefixes = regionPrefixes(awsRegion(env)), ids = listed(env, BEDROCK_CHAT_ID);
  const known = [...prefixes, ""].flatMap(prefix => ids.filter(id => id.startsWith(prefix) && BEDROCK_CHAT_VENDORS.test(id.slice(prefix.length)) && (prefix || !PROFILE_ONLY.test(id))));
  return known.length ? [...new Set(known)] : BEDROCK_CHAT_MODELS;
}

export function vertexGeminiModels(env: NodeJS.ProcessEnv): readonly string[] {
  const known = listed(env, VERTEX_GEMINI_ID).filter(id => /^gemini-\d/.test(id) && !/image|tts|embedding/.test(id));
  return known.length ? known : GEMINI_MODELS;
}

class CloudChatProvider implements Provider {
  constructor(readonly id: string, readonly label: string, private readonly known: () => readonly string[], private readonly extraModels: readonly string[],
    private readonly connect: (model: string) => Provider, private readonly prepare: (request: CompletionRequest) => CompletionRequest = request => request) {}
  get models(): readonly string[] { return [...new Set([...this.known(), ...this.extraModels])]; }
  async complete(request: CompletionRequest): Promise<ModelTurn> { return this.connect(request.model).complete(this.prepare(request)); }
}

export function vertexGemini(env: NodeJS.ProcessEnv, baseUrl = "", extraModels: readonly string[] = [], source = new GoogleTokenSource(env)): Provider {
  const region = env["GOOGLE_VERTEX_LOCATION"] || env["CLOUD_ML_REGION"] || "global", project = googleProject(env), label = "Gemini (Google Vertex)";
  const connection: CompatConnection = { gemini: true, wireModel: model => model.includes("/") ? model : `google/${model}`,
    send: authorized(async (_url, init, fresh) => ({ ...init.headers, authorization: `Bearer ${await source.get(init.signal ?? new AbortController().signal, fresh)}` })) };
  return new CloudChatProvider(VERTEX_GEMINI_ID, label, () => vertexGeminiModels(env), extraModels, () => {
    if (!project) throw new Error("Progetto Google Cloud mancante: imposta GOOGLE_VERTEX_PROJECT");
    const root = `${(baseUrl || vertexRoot(region)).replace(/\/+$/, "")}/v1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(region)}/endpoints/openapi`;
    return new OpenAICompatProvider(VERTEX_GEMINI_ID, label, root, "", [], {}, "compatible", env, connection);
  });
}

export function bedrockChat(env: NodeJS.ProcessEnv, baseUrl = "", extraModels: readonly string[] = [], source = new AwsCredentialSource(env)): Provider {
  const region = awsRegion(env), bearer = env["AWS_BEARER_TOKEN_BEDROCK"]?.trim(), label = "Amazon Bedrock (Chat Completions)";
  const root = `${(baseUrl || `https://bedrock-runtime.${region}.amazonaws.com`).replace(/\/+$/, "")}/openai/v1`;
  const connection: CompatConnection = { send: authorized(async (url, init, fresh) => bearer ? { ...init.headers, authorization: `Bearer ${bearer}` }
    : signAwsRequest({ method: "POST", url, headers: init.headers, body: init.body, region, service: "bedrock" }, await source.get(fresh))) };
  return new CloudChatProvider(BEDROCK_CHAT_ID, label, () => bedrockChatModels(env), extraModels,
    model => new OpenAICompatProvider(BEDROCK_CHAT_ID, label, root, "", [], {}, /(?:^|\.)openai\./.test(model) ? "openai" : "compatible", env, connection), ({ effort: _effort, ...request }) => request);
}
