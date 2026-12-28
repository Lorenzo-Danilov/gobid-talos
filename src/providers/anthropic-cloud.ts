import { retryAfter } from "./retry-after.js";
import { switchedOn } from "../core/values.js";
import { messaggioErroreTurno } from "../core/image-limits.js";
import { resolveMaxTokens } from "../core/model-limits.js";
import type { CompletionRequest, ModelTurn, Provider } from "../core/types.js";
import { anthropicBetaHeader, anthropicTools, claudePrompt, CONTEXT_1M_BETA, FINE_TOOL_STREAMING_BETA, parseAnthropicStream, resumePausedTurns, wants1m, wantsFineToolStreaming, withoutAdvisor } from "./anthropic.js";
import { AwsCredentialSource, awsRegion, signAwsRequest } from "./aws-auth.js";
import { awsEventsAsSse } from "./aws-event-stream.js";
import { anthropicEffort } from "./effort.js";
import { GoogleTokenSource, googleProject } from "./google-auth.js";
import { cachedModelCatalog } from "./models-dev.js";
import { sentModel } from "./model-settings.js";

export interface CloudCall { readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly body: string }
export interface ClaudeCloud {
  readonly id: string;
  readonly label: string;
  models(): readonly string[];
  call(model: string, body: Readonly<Record<string, unknown>>, beta: string, signal: AbortSignal, fresh: boolean): Promise<CloudCall>;
  stream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array>;
}

export const BEDROCK_ID = "amazon-bedrock", VERTEX_ID = "google-vertex-anthropic";
const BEDROCK_MODELS = ["anthropic.claude-opus-5-5", "anthropic.claude-sonnet-5-5", "anthropic.claude-haiku-5-5"];
const VERTEX_MODELS = ["claude-opus-5-5@default", "claude-sonnet-5-5@default", "claude-haiku-5-5@default"];
const JSON_HEADERS = { "content-type": "application/json" };

export function regionPrefixes(region: string): readonly string[] {
  if (region.startsWith("us-gov-")) return ["us-gov.", ""];
  const area = region.startsWith("eu-") ? "eu." : region.startsWith("us-") ? "us." : region.startsWith("ca-") ? "ca." : /^ap-southeast-[246]$/.test(region) ? "au." : /^ap-northeast-[13]$/.test(region) ? "jp." : "apac.";
  return [area, "global."];
}

function catalogued(env: NodeJS.ProcessEnv, provider: string): readonly string[] {
  return cachedModelCatalog(env).list(provider).filter(model => model.status !== "deprecated" && model.id.includes("claude")).map(model => model.id);
}

export function bedrockCloud(env: NodeJS.ProcessEnv, baseUrl = "", source = new AwsCredentialSource(env)): ClaudeCloud {
  const region = awsRegion(env), prefixes = regionPrefixes(region), bearer = env["AWS_BEARER_TOKEN_BEDROCK"]?.trim();
  const root = (baseUrl || `https://bedrock-runtime.${region}.amazonaws.com`).replace(/\/+$/, "");
  return {
    id: BEDROCK_ID, label: "Claude (Amazon Bedrock)",
    models() {
      const known = catalogued(env, BEDROCK_ID).filter(id => prefixes.some(prefix => id.startsWith(`${prefix}anthropic.`)));
      return known.length ? known : BEDROCK_MODELS.map(id => prefixes[0] + id);
    },
    async call(model, body, beta, _signal, fresh) {
      const url = `${root}/model/${encodeURIComponent(model)}/invoke-with-response-stream`;
      const text = JSON.stringify({ anthropic_version: "bedrock-2023-05-31", ...(beta ? { anthropic_beta: beta.split(",") } : {}), ...body });
      const headers = { ...JSON_HEADERS, accept: "application/vnd.amazon.eventstream" };
      if (bearer) return { url, headers: { ...headers, authorization: `Bearer ${bearer}` }, body: text };
      return { url, headers: signAwsRequest({ method: "POST", url, headers, body: text, region, service: "bedrock" }, await source.get(fresh)), body: text };
    },
    stream: awsEventsAsSse,
  };
}

export function vertexRoot(region: string): string {
  if (region === "global") return "https://aiplatform.googleapis.com";
  return region === "us" || region === "eu" ? `https://aiplatform.${region}.rep.googleapis.com` : `https://${region}-aiplatform.googleapis.com`;
}

export function vertexCloud(env: NodeJS.ProcessEnv, baseUrl = "", source = new GoogleTokenSource(env)): ClaudeCloud {
  const region = env["GOOGLE_VERTEX_LOCATION"] || env["CLOUD_ML_REGION"] || "global", project = googleProject(env);
  const root = (baseUrl || vertexRoot(region)).replace(/\/+$/, "");
  return {
    id: VERTEX_ID, label: "Claude (Google Vertex)",
    models() { const known = catalogued(env, VERTEX_ID); return known.length ? known : VERTEX_MODELS; },
    async call(model, body, beta, signal, fresh) {
      if (!project) throw new Error("Progetto Google Cloud mancante: imposta GOOGLE_VERTEX_PROJECT");
      return { url: `${root}/v1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(region)}/publishers/anthropic/models/${encodeURIComponent(model).replace("%40", "@")}:streamRawPredict`,
        headers: { ...JSON_HEADERS, ...(beta ? { "anthropic-beta": beta } : {}), authorization: `Bearer ${await source.get(signal, fresh)}` },
        body: JSON.stringify({ anthropic_version: "vertex-2023-10-16", stream: true, ...body }) };
    },
    stream: body => body,
  };
}

export function usesBedrock(env: NodeJS.ProcessEnv): boolean {
  return switchedOn(env["TALOS_BEDROCK"]) || switchedOn(env["CLAUDE_CODE_USE_BEDROCK"]) || Boolean(env["AWS_BEARER_TOKEN_BEDROCK"]?.trim());
}

export function usesVertex(env: NodeJS.ProcessEnv): boolean {
  return switchedOn(env["TALOS_VERTEX"]) || switchedOn(env["CLAUDE_CODE_USE_VERTEX"]);
}

export class ClaudeCloudProvider implements Provider {
  readonly id: string;
  readonly label: string;
  constructor(private readonly cloud: ClaudeCloud, private readonly env: NodeJS.ProcessEnv, private readonly extraModels: readonly string[] = []) {
    this.id = cloud.id; this.label = cloud.label;
  }

  get models(): readonly string[] { return [...new Set([...this.cloud.models(), ...this.extraModels])]; }

  complete(req: CompletionRequest): Promise<ModelTurn> {
    const { webSearch: _webSearch, ...supported } = withoutAdvisor(req);
    return resumePausedTurns(supported, request => this.completeOnce(request));
  }

  private async completeOnce(req: CompletionRequest): Promise<ModelTurn> {
    const tools = anthropicTools(req);
    const body = { max_tokens: resolveMaxTokens(req.maxTokens, `${this.id}/${req.model}`), ...claudePrompt(req), ...(tools.length ? { tools } : {}),
      ...(req.toolChoice === "none" && tools.length ? { tool_choice: { type: "none" } } : {}), ...anthropicEffort(req.effort, req.model) };
    const beta = anthropicBetaHeader(wants1m(req.model, this.env, req.contextWindow) && CONTEXT_1M_BETA, wantsFineToolStreaming(this.env) && FINE_TOOL_STREAMING_BETA);
    const send = async (fresh: boolean): Promise<Response> => {
      const call = await this.cloud.call(sentModel(this.id, req.model, this.env), body, beta, req.signal, fresh), bytes = Buffer.byteLength(call.body);
      req.onTransport?.({ phase: "request", bytes, rawBytes: bytes });
      return fetch(call.url, { method: "POST", headers: call.headers, body: call.body, signal: req.signal });
    };
    const first = await send(false), res = first.status === 401 || first.status === 403 ? await send(true) : first;
    if (!res.ok || !res.body) return { text: messaggioErroreTurno(this.label, res.status, await res.text().catch(() => res.statusText)), toolCalls: [], stopReason: "error", ...retryAfter(res.headers) };
    return parseAnthropicStream(this.cloud.stream(res.body), req.onDelta, req.onActivity, req.onReasoning, req.onToolDelta, req.model, req.onToolReady, req.onTransport);
  }
}
