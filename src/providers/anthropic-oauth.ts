import { retryAfter } from "./retry-after.js";
import { liveOAuthCredentials } from "./live-oauth-credentials.js";
import {fetchProviderModels} from "./provider-models.js";
import {refreshCliModels} from "./cli-models.js";
import { countAnthropicTokens } from "./count-tokens.js";
import { messaggioErroreTurno } from "../core/image-limits.js";
import type { CliModel } from "./cli-models.js";
import { planLimitsFromHeaders } from "./plan-limits.js";
import type { CompletionRequest, ModelTurn, Provider } from "../core/types.js";
import { encodeRequestBody, sendAnthropicJson, claudePrompt, claudeCacheTtl, parseAnthropicStream, wants1m, CONTEXT_1M_BETA, FINE_TOOL_STREAMING_BETA, wantsFineToolStreaming, anthropicBetaHeader, anthropicTools, advisorBeta, advisorSink, AdvisorRefusals, resumePausedTurns, withoutAdvisor } from "./anthropic.js";
import { anthropicEffort } from "./effort.js";
import { thinkingBindingBeta, withHistoryBinding } from "./thinking-binding.js";
import { resolveMaxTokens } from "../core/model-limits.js";
import { ANTHROPIC_MODELS } from "./catalog.js";
import {

  readClaudeCreds,
  isExpired,
  writeClaudeCreds,
  type OAuthCreds,
} from "./oauth-store.js";

const API_URL = "https://api.anthropic.com/v1/messages";
const TOKEN_URL = "https://console.anthropic.com/v1/oauth/token";
const VERSION = "2023-06-01";
const OAUTH_BETA = "oauth-2025-04-20";
const CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const CLAUDE_CODE_SYSTEM = "You are Claude Code, Anthropic's official CLI for Claude.";

export class AnthropicOAuthProvider implements Provider {
  readonly id = "claude-code";
  readonly label = "Claude Code";
  readonly models: readonly string[];
  private longContextRefused = false;
  readonly modelLabels?: ReadonlyMap<string, { readonly label: string; readonly description?: string }>;

  private readonly liveCredentials: ReturnType<typeof liveOAuthCredentials>;

  constructor(
    private creds: OAuthCreds,
    private readonly env: NodeJS.ProcessEnv,
    private readonly now: () => number = () => Date.now(),
    cliModels?: readonly CliModel[],
  ) {
    this.liveCredentials = liveOAuthCredentials(() => readClaudeCreds(this.env));
    this.models = cliModels!==undefined ? cliModels.map((model) => model.id) : ANTHROPIC_MODELS;
    if (cliModels!==undefined) this.modelLabels = new Map(cliModels.map((model) => [model.id, model]));
  }

  async httpAuthorization(signal: AbortSignal) {
    const secret = await this.ensureToken(signal);
    return secret ? { kind: "bearer" as const, secret } : null;
  }

  async listModels(signal:AbortSignal,options:import("../core/types.js").ModelDiscoveryOptions={}){
    const rows=await refreshCliModels(this.env,{names:["claude"],signal,force:options.force});if(rows.claude!==undefined)return rows.claude;
    const token=await this.ensureToken(signal);return token?fetchProviderModels("https://api.anthropic.com/v1",{authorization:'Bearer '+token,'anthropic-version':VERSION,'anthropic-beta':OAUTH_BETA},signal,true):undefined;
  }

  private async ensureToken(signal: AbortSignal): Promise<string | null> {
    const external = this.liveCredentials.changed();
    if (external !== undefined) { this.creds = external ?? { accessToken: "", refreshToken: "", expiresAt: 0 }; this.longContextRefused = false; }
    if (!this.creds.accessToken && !this.creds.refreshToken) return null;
    if (!isExpired(this.creds, this.now()) || !this.creds.refreshToken) {
      return this.creds.accessToken;
    }
    try {
      const res = await fetch(TOKEN_URL, {
        method: "POST",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          grant_type: "refresh_token",
          refresh_token: this.creds.refreshToken,
          client_id: CLIENT_ID,
        }),
      });
      if (!res.ok) return null;
      const j = (await res.json()) as Record<string, unknown>;
      const signedInMeanwhile = this.liveCredentials.changed();
      if (signedInMeanwhile !== undefined) {
        this.creds = signedInMeanwhile ?? { accessToken: "", refreshToken: "", expiresAt: 0 };
        return this.creds.accessToken || null;
      }
      this.creds = {
        accessToken: String(j["access_token"] ?? ""),
        refreshToken: String(j["refresh_token"] ?? this.creds.refreshToken),
        expiresAt: this.now() + Number(j["expires_in"] ?? 0) * 1000,
      };
      writeClaudeCreds(this.env, this.creds);
      this.liveCredentials.acknowledge();
      return this.creds.accessToken;
    } catch {
      return null;
    }
  }

  async countTokens(request:import("../core/types.js").TokenCountRequest):Promise<number>{
    const token=await this.ensureToken(request.signal);if(!token)throw new Error("Accesso Claude Code non valido per il conteggio token");
    return countAnthropicTokens(request,{authorization:`Bearer ${token}`,"anthropic-beta":OAUTH_BETA},CLAUDE_CODE_SYSTEM);
  }
  private readonly advisorRefusals = new AdvisorRefusals();

  complete(req: CompletionRequest): Promise<ModelTurn> {
    return resumePausedTurns(this.advisorRefusals.attach(req), r => this.completeOnce(r));
  }

  private async completeOnce(req: CompletionRequest): Promise<ModelTurn> {
    const token = await this.ensureToken(req.signal);
    if (!token) {
      return {
        text: "Accesso Claude Code scaduto o non valido. Usa /login in Talos oppure esegui `claude auth login`. Se hai gia' fatto login, Talos rilegge le credenziali alla prossima richiesta.",
        toolCalls: [],
        stopReason: "error",
      };
    }

    const prompt = claudePrompt(req, claudeCacheTtl(this.env));
    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: resolveMaxTokens(req.maxTokens, `anthropic/${req.model}`),
      system: [
        { type: "text", text: CLAUDE_CODE_SYSTEM },
        ...prompt.system,
      ],
      messages: prompt.messages,
      stream: true,
      ...(req.toolChoice==='none'?{tool_choice:{type:'none'}}:{}),
      tools: anthropicTools(req),
    };
    const effort = anthropicEffort(req.effort, req.model);
    if (effort) Object.assign(body, effort);

    const json = JSON.stringify(withHistoryBinding(body, req.model));
    const send = (long: boolean) => sendAnthropicJson(json, this.env, gzip => {
      const encoded = encodeRequestBody(json, gzip);
      req.onTransport?.({ phase: "request", bytes: encoded.sent, rawBytes: encoded.raw });
      return fetch(API_URL, {
      method: "POST",
      signal: req.signal,
      headers: {
        ...encoded.headers,
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "anthropic-version": VERSION,
        "anthropic-beta": anthropicBetaHeader(
          OAUTH_BETA,
          long && CONTEXT_1M_BETA,
          wantsFineToolStreaming(this.env) && FINE_TOOL_STREAMING_BETA,
          advisorBeta(req),
          thinkingBindingBeta(req.model),
        ),
      },
      body: encoded.body,
    });
    });
    const long = !this.longContextRefused && wants1m(req.model, this.env, req.contextWindow);
    let res = await send(long);
    let detail = "";
    if (long && res.status === 429) {
      detail = await res.text().catch(() => res.statusText);
      if (/long context|credits are required/i.test(detail)) {
        this.longContextRefused = true;
        detail = "";
        res = await send(false);
      }
    }

    const limits = planLimitsFromHeaders(this.id, res.headers);
    if (!res.ok || !res.body) {
      detail ||= await res.text().catch(() => res.statusText);
      if (this.advisorRefusals.refuse(req, res.status, detail)) return this.completeOnce(withoutAdvisor(req));
      return {
        text: messaggioErroreTurno("Claude Code OAuth", res.status, detail),
        toolCalls: [],
        stopReason: "error", ...retryAfter(res.headers),
        ...(limits ? { limits } : {}),
      };
    }
    const turn = await parseAnthropicStream(res.body, req.onDelta, req.onActivity, req.onReasoning, req.onToolDelta,req.model,req.onToolReady,req.onTransport,advisorSink(req));
    return limits ? { ...turn, limits } : turn;
  }
}
