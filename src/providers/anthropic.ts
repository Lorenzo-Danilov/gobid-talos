import { retryAfter } from "./retry-after.js";
import { switchedOn } from "../core/values.js";
import {AnthropicContentCollector,nativeAnthropicReplay,ADVISOR_BLOCK_TYPES} from "./anthropic-native-content.js";
import {fetchProviderModels} from "./provider-models.js";
import { NO_STRICT, strictPlan, type StrictPlan } from "./strict-tools.js";
import { sentModel } from "./model-settings.js";
import {explicitModelBlocks} from '../core/model-text-blocks.js';
import { retireStaleAttachments } from "./attachment-history.js";
import {forkRequestParts} from '../core/model-fork-context.js';
import { countAnthropicTokens } from "./count-tokens.js";
import { appendFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { messaggioErroreTurno, verifica as verificaImmagine } from "../core/image-limits.js";
import { imageMimeOf } from "../core/image-mime.js";
import { planLimitsFromHeaders } from "./plan-limits.js";
import { errorTimingDetail } from "./provider-reset.js";
import { ADVISOR_BETA, ADVISOR_TOOL_NAME, advisorResultEvent, advisorToolDefinition, isAdvisorRefusal, type AdvisorEvent } from "./advisor.js";
import { nativeContentDigest } from "../core/native-content-digest.js";
import type {
  CompletionRequest,
  ModelTurn,
  Provider,
  ToolCallPart,
  ContentPart,
} from "../core/types.js";

function debugStreamEvent(evt: Record<string, unknown>): void {
  const file = process.env["TALOS_DEBUG_STREAM"];
  if (!file) return;
  try {
    const type = String(evt["type"] ?? "");
    let extra = "";
    if (type === "content_block_start") {
      const b = evt["content_block"] as Record<string, unknown> | undefined;
      const inputKeys = b?.["input"] && typeof b["input"] === "object" ? Object.keys(b["input"] as object) : [];
      extra = `idx=${evt["index"]} block=${b?.["type"]} inputKeys=[${inputKeys.join(",")}]`;
    } else if (type === "content_block_delta") {
      const d = evt["delta"] as Record<string, unknown> | undefined;
      const pj = d?.["partial_json"];
      extra = `idx=${evt["index"]} delta=${d?.["type"]} pjLen=${typeof pj === "string" ? pj.length : "-"}`;
    } else if (type === "message_delta") {
      const d = evt["delta"] as Record<string, unknown> | undefined;
      extra = `stop=${d?.["stop_reason"]}`;
    }
    appendFileSync(file, `${type} ${extra}\n`, "utf8");
  } catch {
  }
}

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const VERSION = "2023-06-01";

interface ApiBlock {
  type: string;
  id?: string;
  tool_use_id?: string;
  [k: string]: unknown;
}
interface ApiMessage {
  role: string;
  content: ApiBlock[];
}

const ANTHROPIC_RASTER_MIME = /^image\/(?:png|jpeg|webp|gif)$/i;

function looksLikeSvgBase64(data: string): boolean {
  try {
    const head = Buffer.from(data.replace(/\s+/g, "").slice(0, 16384), "base64")
      .toString("utf8").replace(/^\uFEFF/u, "").trimStart();
    return /^(?:<\?xml\b[^>]*>\s*)?(?:<!--[^]*?-->\s*)?<svg\b/is.test(head);
  } catch {
    return false;
  }
}

function nomeLeggibile(source?: string): string | undefined {
  const s = String(source ?? "").trim();
  if (!s) return undefined;
  return s.split(/[\\/]/).pop() || undefined;
}

function anthropicImageBlock(image: { readonly mime: string; readonly data: string; readonly source?: string }): ApiBlock {
  if (!ANTHROPIC_RASTER_MIME.test(image.mime) || looksLikeSvgBase64(image.data)) {
    return { type: "text", text: "[Allegato SVG/vettoriale disponibile come file; payload immagine non reinviato.]" };
  }
  const verdetto = verificaImmagine(image.data, { nome: nomeLeggibile(image.source) });
  if (!verdetto.ok) return { type: "text", text: `[${verdetto.spiegazione}]` };
  return {
    type: "image",
    source: { type: "base64", media_type: imageMimeOf(image.data, image.mime), data: image.data },
  };
}

export function closedTurnBoundary(messages: CompletionRequest["messages"], env: NodeJS.ProcessEnv = process.env): number {
  if (!switchedOn(env["TALOS_DROP_OLD_THINKING"]) || switchedOn(env["TALOS_KEEP_OLD_THINKING"])) return -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === "user" && m.content.length && m.content.every((part) => part.type !== "tool_result")) return i;
  }
  return -1;
}

function withAdvisorBlocks(native: readonly Record<string, unknown>[] | undefined, advisor: boolean): readonly Record<string, unknown>[] | undefined {
  if (!native || advisor) return native;
  const kept = native.filter(block => !ADVISOR_BLOCK_TYPES.includes(String(block["type"])));
  return kept.length ? kept : undefined;
}

function replayFor(m: CompletionRequest["messages"][number], index: number, boundary: number, model: string): readonly Record<string, unknown>[] | undefined {
  const native = nativeAnthropicReplay(m, model);
  if (!native || index >= boundary) return native;
  const kept = native.filter((block) => block.type !== "thinking" && block.type !== "redacted_thinking");
  return kept.length ? kept : undefined;
}

export function toAnthropicMessages(req: CompletionRequest, keepLatest = true): unknown[] {
  req = { ...req, messages: retireStaleAttachments(req.messages, (part) => part.kind === "audio" || part.mime !== "application/pdf", keepLatest) };
  const boundary = closedTurnBoundary(req.messages);
  const mapped: ApiMessage[] = req.messages
    .map((m, index) => ({ m, native: withAdvisorBlocks(replayFor(m, index, boundary, req.model), Boolean(req.advisorModel)) }))
    .filter(({ m, native }) => m.role !== "system" && !(m.role === "assistant" && m.nativeContent && !m.content.length && !native))
    .map(({ m, native }) => {
      const content = native ? [...native] as ApiBlock[] : m.content.map((part): ApiBlock => {
        switch (part.type) {
          case "text":
            return { type: "text", text: part.text };
          case "tool_call":
            return { type: "tool_use", id: part.id, name: part.name, input: part.input };
          case "tool_result":
            return {
              type: "tool_result",
              tool_use_id: part.callId,
              content: part.media?.length
                ? [
                  { type: "text", text: part.output || "Risultato visivo del tool." },
                  ...part.media.map((image) => anthropicImageBlock(image)),
                ]
                : part.output || (part.isError ? EMPTY_ERROR_RESULT : part.output),
              is_error: part.isError,
            };
          case "attachment":
            if(part.kind === "audio") throw new Error("Il provider Anthropic non supporta allegati audio; scegliere un modello compatibile");
            if(part.mime !== "application/pdf") throw new Error("Il provider Anthropic supporta documenti binari PDF");
            return {type:"document",source:{type:"base64",media_type:part.mime,data:part.data}} as ApiBlock;
          case "image":
            return anthropicImageBlock(part);
        }
      });
      const role = m.role === "tool" ? "user" : m.role;
      return { role, content: native ? content : content.filter(block => block.type !== "text" || String(block.text).trim()) };
    })
    .filter(message => message.content.length);
  return normalizeToolPairing(uniqueToolUseIds(mapped));
}

function uniqueToolUseIds(messages: ApiMessage[]): ApiMessage[] {
  const used = new Set<string>();
  let renamed = new Map<string, string>();
  return messages.map(message => {
    if (message.role === "assistant") renamed = new Map();
    let changed = false;
    const content = message.content.map(block => {
      if (block.type === "tool_use") {
        const id = String(block.id);
        let unique = id;
        for (let copy = 2; used.has(unique); copy += 1) unique = `${id}_${copy}`;
        used.add(unique);
        if (unique === id) return block;
        renamed.set(id, unique);
        changed = true;
        return { ...block, id: unique };
      }
      const replacement = block.type === "tool_result" ? renamed.get(String(block.tool_use_id)) : undefined;
      if (!replacement) return block;
      changed = true;
      return { ...block, tool_use_id: replacement };
    });
    return changed ? { ...message, content } : message;
  });
}

function orderedToolResults(content: ApiBlock[], openIds: ReadonlySet<string>): ApiBlock[] {
  const answered = new Set<string>(), results: ApiBlock[] = [], others: ApiBlock[] = [];
  for (const block of content) {
    if (block.type !== "tool_result") { others.push(block); continue; }
    const id = String(block.tool_use_id);
    if (!openIds.has(id) || answered.has(id)) continue;
    answered.add(id);
    results.push(block);
  }
  return [...results, ...others];
}

export function normalizeToolPairing(messages: ApiMessage[]): ApiMessage[] {
  const out: ApiMessage[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m) continue;

    if (m.role === "assistant") {
      const toolUseIds = m.content.filter((c) => c.type === "tool_use").map((c) => String(c.id));
      out.push(m);
      if (toolUseIds.length) {
        const next = messages[i + 1];
        const provided = new Set<string>();
        if (next && next.role === "user") {
          for (const c of next.content) {
            if (c.type === "tool_result") provided.add(String(c.tool_use_id));
          }
        }
        const missing = toolUseIds.filter((id) => !provided.has(id));
        if (missing.length) {
          const synth: ApiBlock[] = missing.map((id) => ({
            type: "tool_result",
            tool_use_id: id,
            content: INTERRUPTED_TOOL_RESULT,
            is_error: true,
          }));
          if (next && next.role === "user" && next.content.some((c) => c.type === "tool_result")) {
            next.content = [...synth, ...next.content];
          } else {
            out.push({ role: "user", content: synth });
          }
        }
      }
      continue;
    }

    if (m.role === "user" && m.content.some((c) => c.type === "tool_result")) {
      const prev = out[out.length - 1];
      const openIds = new Set<string>(
        prev && prev.role === "assistant"
          ? prev.content.filter((c) => c.type === "tool_use").map((c) => String(c.id))
          : [],
      );
      const filtered = orderedToolResults(m.content, openIds);
      if (filtered.length) out.push({ role: "user", content: filtered });
      continue;
    }

    out.push(m);
  }
  return out;
}

export type CacheTtl = "5m" | "1h";

export function claudeCacheTtl(env: NodeJS.ProcessEnv): CacheTtl {
  return env["TALOS_CLAUDE_CACHE_TTL"] === "1h" ? "1h" : "5m";
}

const CACHE_TTL_MS: Record<CacheTtl, number> = { "5m": 300_000, "1h": 3_600_000 };

function reportedCacheTtlMs(usage: Record<string, unknown>): number | undefined {
  const creation = usage["cache_creation"] as Record<string, unknown> | undefined;
  if (Number(creation?.["ephemeral_5m_input_tokens"] ?? 0) > 0) return CACHE_TTL_MS["5m"];
  if (Number(creation?.["ephemeral_1h_input_tokens"] ?? 0) > 0) return CACHE_TTL_MS["1h"];
  return undefined;
}

function cacheControl(ttl: CacheTtl): Record<string, string> {
  return { type: "ephemeral", ...(ttl === "1h" ? { ttl } : {}) };
}

export function canAppendConversationSystem(messages: readonly unknown[]): boolean {
  return (messages[messages.length - 1] as { role?: string } | undefined)?.role === "user";
}

export function supportsConversationSystem(model: string): boolean {
  return /^claude-(?:opus-(?:5(?:-\d)?|4-8)|(?:fable|mythos)-5(?:-\d)?|sonnet-5-[56]|haiku-5-5)(?:-\d{8})?$/.test(model);
}

export function withSystemCache(system: string, turnContext = "", ttl: CacheTtl = "5m"): unknown[] {
  return [
    { type: "text", text: system, cache_control: cacheControl(ttl) },
    ...(turnContext ? [{
      type: "text",
      text: `[TALOS_LIVE_TURN_CONTEXT]\n${turnContext}\n[/TALOS_LIVE_TURN_CONTEXT]`,
    }] : []),
  ];
}

export function applyMessageCache(messages: unknown[], ttl: CacheTtl = "5m"): unknown[] {
  const copy = messages.map((message) => {
    const m = message as { content?: Record<string, unknown>[] };
    return { ...m, ...(Array.isArray(m.content) ? { content: m.content.map(b => ({ ...b })) } : {}) };
  });
  markCacheBreakpoint(copy[copy.length - 1], ttl);
  if (copy.length > 1) markCacheBreakpoint(copy[copy.length - 2], ttl);
  return copy;
}

function markCacheBreakpoint(message: unknown, ttl: CacheTtl): void {
  const target = message as { content?: unknown[] } | undefined;
  if (!target || !Array.isArray(target.content) || !target.content.length) return;
  const blocks = target.content as Record<string, unknown>[];
  const lastBlock = blocks[blocks.length - 1];
  if (lastBlock && ["text","image","document","tool_use","tool_result"].includes(String(lastBlock.type))) lastBlock["cache_control"] = cacheControl(ttl);
}

export const INTERRUPTED_REPLY_CONTINUATION = "[La risposta precedente si e' interrotta. Continua da dove eri rimasto, senza ripetere cio' che hai gia' scritto.]";
const EMPTY_ERROR_RESULT = "Errore senza dettagli.";
const RESUMED_CONVERSATION = "[Conversazione ripresa da un punto intermedio.]";

function startWithUserTurn(messages: unknown[]): unknown[] {
  return (messages[0] as { role?: string } | undefined)?.role === "assistant"
    ? [{ role: "user", content: [{ type: "text", text: RESUMED_CONVERSATION }] }, ...messages] : messages;
}

export function endWithUserTurn(messages: unknown[]): unknown[] {
  const last = messages[messages.length - 1] as { role?: string; content?: unknown } | undefined;
  if (last?.role === "assistant" && hasPendingServerTool(last.content)) return messages;
  if (last?.role === "assistant") messages.push({ role: "user", content: [{ type: "text", text: INTERRUPTED_REPLY_CONTINUATION }] });
  return messages;
}

function hasPendingServerTool(content: unknown): boolean {
  if (!Array.isArray(content)) return false;
  const blocks = content as Record<string, unknown>[];
  const done = new Set(blocks.filter(b => b?.["type"] === "advisor_tool_result").map(b => String(b["tool_use_id"])));
  return blocks.some(b => b?.["type"] === "server_tool_use" && !done.has(String(b["id"])));
}

export function anthropicTools(req: CompletionRequest, { schemas }: StrictPlan = NO_STRICT): unknown[] {
  return [
    ...req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: schemas.get(t.name) ?? t.inputSchema, ...(schemas.has(t.name) ? { strict: true } : {}) })),
    ...(req.advisorModel ? [advisorToolDefinition(req.advisorModel)] : []),
    ...(req.webSearch ? [ANTHROPIC_WEB_SEARCH_TOOL] : []),
  ];
}

export const ANTHROPIC_WEB_SEARCH_TOOL = { type: "web_search_20260209", name: "web_search", max_uses: 10, allowed_callers: ["direct"] } as const;

export function advisorBeta(req: CompletionRequest): string | false {
  return Boolean(req.advisorModel) && ADVISOR_BETA;
}

export class AdvisorRefusals {
  private refused = new Set<string>();
  attach(req: CompletionRequest): CompletionRequest {
    if (!req.advisorModel || !this.refused.has(req.advisorModel)) return req;
    const { advisorModel: _a, onAdvisor: _o, ...rest } = req;
    return rest;
  }
  refuse(req: CompletionRequest, status: number, detail: string): boolean {
    if (!req.advisorModel || !isAdvisorRefusal(status, detail)) return false;
    this.refused.add(req.advisorModel);
    req.onAdvisor?.({ phase: "unavailable", code: "not_accepted", model: req.advisorModel });
    return true;
  }
}

export function withoutAdvisor(req: CompletionRequest): CompletionRequest {
  const { advisorModel: _a, onAdvisor: _o, ...rest } = req;
  return rest;
}

export function advisorSink(req: CompletionRequest): ((event: AdvisorEvent) => void) | undefined {
  const model = req.advisorModel, sink = req.onAdvisor;
  return model && sink ? (event) => sink({ ...event, model }) : undefined;
}

export async function resumePausedTurns(req: CompletionRequest, once: (req: CompletionRequest) => Promise<ModelTurn>): Promise<ModelTurn> {
  const turns: ModelTurn[] = [await once(req)];
  let messages = req.messages;
  for (let round = 0; round < 4 && !req.signal.aborted; round++) {
    const last = turns[turns.length - 1]!;
    if (!last.paused || !last.nativeContent || last.stopReason === "error") break;
    messages = [...messages, { role: "assistant", content: turnParts(last), nativeContent: last.nativeContent }];
    turns.push(await once({ ...req, messages }));
  }
  const last = turns[turns.length - 1]!;
  const { paused: _p, ...closed } = last;
  if (turns.length === 1) return closed;
  if (last.stopReason === "error") return closed;
  const text = turns.map(t => t.text).join("");
  const toolCalls = turns.flatMap(t => [...t.toolCalls]);
  const content = turnParts({ text, toolCalls });
  const natives = turns.map(t => t.nativeContent);
  const nativeContent = natives.every(Boolean) ? { format: "anthropic" as const, model: natives[0]!.model,
    contentDigest: nativeContentDigest(content), blocks: natives.flatMap(n => [...n!.blocks]) } : undefined;
  return { ...closed, text, toolCalls, ...(nativeContent ? { nativeContent } : {}) };
}

function turnParts(turn: Pick<ModelTurn, "text" | "toolCalls">): ContentPart[] {
  return [...(turn.text ? [{ type: "text" as const, text: turn.text }] : []), ...turn.toolCalls];
}

export function claudePrompt(req: CompletionRequest, ttl: CacheTtl = "5m", keepLatest = true):{system:unknown[];messages:unknown[]} {
  const fork=forkRequestParts(req);
  if(fork){const prefix=claudePrompt(fork.prefix,ttl,false);return {system:prefix.system,messages:endWithUserTurn([...prefix.messages,...toAnthropicMessages(fork.suffix)])};}
  const inline = supportsConversationSystem(req.model);
  const messages = endWithUserTurn(startWithUserTurn(toAnthropicMessages(req, keepLatest)));
  if (req.cacheBlocks) {
    const explicit=explicitModelBlocks(req)!;
    const project = (blocks: readonly import("../core/model-text-blocks.js").ModelTextBlock[]) => blocks.map(block => ({ type: "text", text: block.text, ...(block.cache ? { cache_control: cacheControl(ttl) } : {}) }));
    const last = messages[messages.length - 1] as { role?: string; content?: unknown[] } | undefined;
    if (!last || last.role !== "user") throw new Error("Blocchi cache senza prompt utente finale");
    const prompt = project(explicit.prompt.filter(block => block.text.trim()));
    if (prompt.length) last.content = prompt;
    const system=project(explicit.system);
    if(req.turnContext){
      const context={type:'text',text:`[TALOS_LIVE_TURN_CONTEXT]\n${req.turnContext}\n[/TALOS_LIVE_TURN_CONTEXT]`};
      if(inline&&canAppendConversationSystem(messages))messages.push({role:'system',content:[context]});else system.push(context);
    }
    return { system, messages };
  }
  const cached = applyMessageCache(messages, ttl);
  const appendInline = inline && canAppendConversationSystem(cached);
  if (appendInline && req.turnContext) cached.push({ role: "system", content: [{
    type: "text", text: `[TALOS_LIVE_TURN_CONTEXT]\n${req.turnContext}\n[/TALOS_LIVE_TURN_CONTEXT]`,
  }] });
  return {
    system: withSystemCache(req.system, appendInline ? "" : req.turnContext, ttl),
    messages: cached,
  };
}

import { MESSAGE_THREADS_BETA, MessageThreads, wantsMessageThreads } from "./message-thread.js";
import { anthropicEffort } from "./effort.js";
import { thinkingBindingBeta, withHistoryBinding } from "./thinking-binding.js";
import { resolveMaxTokens } from "../core/model-limits.js";
import { ANTHROPIC_MODELS } from "./catalog.js";
import { INTERRUPTED_TOOL_RESULT } from "../core/interrupted-tools.js";

export const CONTEXT_1M_BETA = "context-1m-2025-08-07";

export const FINE_TOOL_STREAMING_BETA = "fine-grained-tool-streaming-2025-05-14";

export function wantsFineToolStreaming(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|false|off|no)$/i.test((env["TALOS_FINE_TOOL_STREAMING"] ?? "").trim());
}

export function anthropicBetaHeader(...betas: (string | false | undefined)[]): string {
  return betas.filter((b): b is string => Boolean(b)).join(",");
}

export function wants1m(model: string, env: NodeJS.ProcessEnv, contextWindow = 0): boolean {
  const flag = (env["TALOS_CONTEXT_1M"] ?? "").trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  const m = model.toLowerCase();
  if (m.includes("1m")) return true;
  if (/^(1|true|yes|on)$/.test(flag)) return true;
  if (contextWindow > 0) return contextWindow >= 1_000_000;
  const w = Number(env["TALOS_CONTEXT_WINDOW"]);
  if (Number.isFinite(w) && w >= 1_000_000) return true;
  return /opus-4|sonnet-4/.test(m);
}

export class AnthropicProvider implements Provider {
  readonly id = "anthropic";
  readonly label = "Anthropic";
  readonly models = ANTHROPIC_MODELS;

  private readonly baseUrl: string;

  constructor(private readonly apiKey: string, baseUrl = DEFAULT_BASE_URL, private readonly bearer = false) {
    this.baseUrl = (baseUrl.trim() || DEFAULT_BASE_URL).replace(/\/+$/, "").replace(/\/v1$/, "");
  }
  private access(): Record<string, string> { return this.bearer ? { authorization: `Bearer ${this.apiKey}` } : { "x-api-key": this.apiKey }; }
  listModels(signal:AbortSignal){return fetchProviderModels(`${this.baseUrl}/v1`,{...this.access(),"anthropic-version":VERSION},signal,true);}

  async httpAuthorization(_signal: AbortSignal) { return this.apiKey && this.baseUrl === DEFAULT_BASE_URL ? { kind: "api-key" as const, secret: this.apiKey } : null; }

  countTokens(request: import("../core/types.js").TokenCountRequest) { return countAnthropicTokens(request,this.access(),undefined,this.baseUrl); }

  private readonly advisorRefusals = new AdvisorRefusals();
  private readonly threads = new MessageThreads();

  complete(req: CompletionRequest): Promise<ModelTurn> {
    return resumePausedTurns(this.advisorRefusals.attach(req), r => this.completeOnce(r));
  }

  private async completeOnce(req: CompletionRequest, threadMode: "auto" | "replay" | "without-thread" = "auto", strict: StrictPlan = strictPlan(req.tools, this.baseUrl, req.model, process.env)): Promise<ModelTurn> {
    const body: Record<string, unknown> = {
      model: sentModel("anthropic", req.model, process.env),
      max_tokens: resolveMaxTokens(req.maxTokens, `anthropic/${req.model}`),
      ...claudePrompt(req, claudeCacheTtl(process.env)),
      stream: true,
      ...(req.toolChoice==='none'?{tool_choice:{type:'none'}}:{}),
      tools: anthropicTools(req, strict),
    };
    const effort = anthropicEffort(req.effort, req.model);
    if (effort) Object.assign(body, effort);

    const headers: Record<string, string> = {
      "content-type": "application/json",
      ...this.access(),
      "anthropic-version": VERSION,
    };
    const beta = anthropicBetaHeader(
      wants1m(req.model, process.env, req.contextWindow) && CONTEXT_1M_BETA,
      wantsFineToolStreaming(process.env) && FINE_TOOL_STREAMING_BETA,
      advisorBeta(req),
      thinkingBindingBeta(req.model),
    );
    const complete = withHistoryBinding(body, req.model);
    const thread = threadMode !== "without-thread" && this.baseUrl === DEFAULT_BASE_URL && wantsMessageThreads(process.env) ? this.threads.plan(complete, beta, threadMode === "replay") : undefined;
    const betas = anthropicBetaHeader(beta, thread && MESSAGE_THREADS_BETA);
    if (betas) headers["anthropic-beta"] = betas;

    const json = JSON.stringify(thread?.body ?? complete);
    const res = await sendAnthropicJson(json, process.env, gzip => {
      const encoded = encodeRequestBody(json, gzip);
      req.onTransport?.({ phase: "request", bytes: encoded.sent, rawBytes: encoded.raw });
      return fetch(`${this.baseUrl}/v1/messages`, { method: "POST", signal: req.signal, headers: { ...headers, ...encoded.headers }, body: encoded.body });
    });

    const limits = planLimitsFromHeaders(this.id, res.headers);
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => res.statusText);
      const recovery = thread && this.threads.recover(thread, detail);
      if (recovery) return this.completeOnce(req, recovery, strict);
      if (strict.refuse(res.status, detail)) return this.completeOnce(req, threadMode, NO_STRICT);
      if (this.advisorRefusals.refuse(req, res.status, detail)) return this.completeOnce(withoutAdvisor(req));
      return {
        text: messaggioErroreTurno("provider Anthropic", res.status, detail),
        toolCalls: [],
        stopReason: "error", ...retryAfter(res.headers),
        ...(limits ? { limits } : {}),
      };
    }

    let messageId = "";
    const turn = await parseAnthropicStream(res.body, req.onDelta, req.onActivity, req.onReasoning, req.onToolDelta,req.model,req.onToolReady,req.onTransport,advisorSink(req), id => { messageId = id; });
    if (thread && messageId && turn.nativeContent && !turn.refusal && !turn.paused && (turn.stopReason === "end" || turn.stopReason === "tool_use")) this.threads.record(thread, messageId, turn.nativeContent.blocks);
    return limits ? { ...turn, limits } : turn;
  }
}

const GZIP_MIN_BYTES = 32 * 1024;
let gzipRefused = false;

export function wantsRequestGzip(json: string, env: NodeJS.ProcessEnv): boolean {
  return !gzipRefused && !/^(0|off|false)$/i.test(env["TALOS_ANTHROPIC_GZIP"] ?? "") && Buffer.byteLength(json) >= GZIP_MIN_BYTES;
}

export function encodeRequestBody(json: string, gzip: boolean): { body: string | Uint8Array; headers: Record<string, string>; raw: number; sent: number } {
  const raw = Buffer.byteLength(json);
  if (!gzip) return { body: json, headers: {}, raw, sent: raw };
  const packed = new Uint8Array(gzipSync(json, { level: 6 }));
  return { body: packed, headers: { "content-encoding": "gzip" }, raw, sent: packed.byteLength };
}

export async function sendAnthropicJson(json: string, env: NodeJS.ProcessEnv, send: (gzip: boolean) => Promise<Response>): Promise<Response> {
  const gzip = wantsRequestGzip(json, env);
  const res = await send(gzip);
  if (!gzip || (res.status !== 400 && res.status !== 415)) return res;
  const detail = await res.clone().text().catch(() => "");
  if (res.status !== 415 && !/encoding|gzip|compress|json|parse/i.test(detail)) return res;
  gzipRefused = true;
  return send(false);
}

export function __resetRequestGzip(): void { gzipRefused = false; }

export async function parseAnthropicStream(
  body: ReadableStream<Uint8Array>,
  onDelta?: (chunk: string) => void,
  onActivity?: (label: string) => void,
  onReasoning?: (chunk: string) => void,
  onToolDelta?: CompletionRequest["onToolDelta"],
  nativeModel = "",
  onToolReady?: CompletionRequest["onToolReady"],
  onTransport?: CompletionRequest["onTransport"],
  onAdvisor?: (event: AdvisorEvent) => void,
  onMessageId?: (id: string) => void,
): Promise<ModelTurn> {
  onTransport?.({ phase: "connected" });
  let paused = false;
  const reader = body.getReader();
  const nativeCollector=new AnthropicContentCollector();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let stopReason: ModelTurn["stopReason"] | undefined;
  let refusal: ModelTurn["refusal"];
  let sawTerminal = false;
  let streamError: string | undefined;
  let readError: unknown;
  let usage: ModelTurn["usage"];
  const readyBlocks = new Map<number, ToolCallPart>();
  const announcedBlocks = new Set<number>();

  const partial = new Map<number, { id: string; name: string; json: string; seedJson?: string }>();
  const toolCalls: ToolCallPart[] = [];
  const announced = new Map<number, number>();

  const processLine = (line: string): void => {
    if (streamError || !line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(data) as Record<string, unknown>;
    } catch {
      streamError = "Risposta Anthropic non valida: evento SSE JSON illeggibile.";
      return;
    }
    debugStreamEvent(evt);
    nativeCollector.push(evt);
    if (evt["type"] === "message_start") onMessageId?.(String((evt["message"] as Record<string, unknown> | undefined)?.["id"] ?? ""));

    const providerError = readAnthropicError(evt);
    if (providerError) {
      streamError = providerError;
      stopReason = "error";
      sawTerminal = true;
      return;
    }

    if (evt["type"] === "content_block_start") {
      const block = evt["content_block"] as Record<string, unknown> | undefined;
      if (block?.["type"] === "server_tool_use" && block["name"] === ADVISOR_TOOL_NAME) {
        onActivity?.("consulto l'advisor…");
        onAdvisor?.({ phase: "start" });
      } else if (block?.["type"] === "advisor_tool_result") onAdvisor?.(advisorResultEvent(block));
    }
    if (evt["type"] === "message_delta" && (evt["delta"] as Record<string, unknown> | undefined)?.["stop_reason"] === "pause_turn") {
      paused = true;
      stopReason = "end";
      sawTerminal = true;
    }

    handleEvent(evt, partial, toolCalls, (t) => {
      text += t;
      onDelta?.(t);
    }, onActivity, announced, onReasoning, onToolDelta);
    if (evt["type"] === "message_delta" && (evt["delta"] as Record<string, unknown> | undefined)?.["stop_reason"] === "refusal") refusal = { reason: "refusal" };
    if (onToolReady && !streamError && !refusal && evt["type"] === "content_block_stop") {
      const index = Number(evt["index"]), block = partial.get(index);
      if (block) {
        try {
          const input: unknown = JSON.parse(block.json || block.seedJson || "{}");
          if (input && typeof input === "object" && !Array.isArray(input))
            readyBlocks.set(index, { type: "tool_call", id: block.id, name: block.name, input: input as Record<string, unknown> });
        } catch { }
        for (const [key] of partial) {
          if (announcedBlocks.has(key)) continue;
          const ready = readyBlocks.get(key);
          if (!ready) break;
          announcedBlocks.add(key);
          onToolReady(ready);
        }
      }
    }
    const sr = readStopReason(evt);
    if (sr) {
      stopReason = sr;
      sawTerminal = true;
    } else if (!paused && hasUnknownStopReason(evt)) {
      const delta = evt["delta"] as Record<string, unknown>;
      streamError = `Risposta Anthropic terminata con stop_reason non supportato: ${String(delta["stop_reason"])}.`;
      stopReason = "error";
      sawTerminal = true;
    } else if (evt["type"] === "message_stop") {
      stopReason ??= "end";
      sawTerminal = true;
    }
    const u = readUsage(evt, usage);
    if (u) usage = u;
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength) onTransport?.({ phase: "data", bytes: value.byteLength });
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) processLine(line);
    }
  } catch (err) {
    readError = err;
  }
  buffer += decoder.decode();
  if (buffer) for (const line of buffer.split("\n")) processLine(line);

  if (streamError) {
    return { text: streamError, toolCalls: [], stopReason: "error", usage };
  }
  if (!sawTerminal) {
    return prematureAnthropicTurn("Anthropic", text, readError, usage);
  }

  for (const p of partial.values()) {
    let input: Record<string, unknown> = {};
    const tryParse = (raw: string): Record<string, unknown> | null => {
      if (!raw) return null;
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return null;
      }
    };
    const parsed = tryParse(p.json) ?? tryParse(p.seedJson ?? "");
    input = parsed ?? {};
    const rawChars = (p.json || p.seedJson || "").length;
    toolCalls.push({
      type: "tool_call",
      id: p.id,
      name: p.name,
      input,
      ...(parsed === null && rawChars > 0 ? { inputTruncatedChars: rawChars } : {}),
    });
  }

  if (toolCalls.length > 0 && stopReason !== "max_tokens") stopReason = "tool_use";
  const normalized:import("../core/types.js").ContentPart[]=[...(text?[{type:"text" as const,text}]:[]),...toolCalls];
  const nativeContent=refusal?undefined:nativeCollector.finish(nativeModel,normalized);
  return { ...(nativeContent?{nativeContent}:{}),text, toolCalls: refusal ? [] : toolCalls, stopReason: refusal ? "end" : stopReason ?? "end", usage, ...(refusal ? { refusal } : {}), ...(paused && !refusal && !toolCalls.length ? { paused: true } : {}) };
}

function prematureAnthropicTurn(
  provider: string,
  streamedText: string,
  readError?: unknown,
  usage?: ModelTurn["usage"],
): ModelTurn {
  if (!streamedText) {
    const detail = readError instanceof Error && readError.message ? ` (${readError.message})` : "";
    return {
      text: `Errore di rete: connection closed prima che ${provider} completasse la risposta${detail}.`,
      toolCalls: [],
      stopReason: "error",
      usage,
    };
  }
  return {
    text: `Risposta ${provider} incompleta: EOF prematuro dopo ${streamedText.length} caratteri; le chiamate incomplete sono state scartate.`,
    toolCalls: [],
    stopReason: "error",
    usage,
  };
}

function handleEvent(
  evt: Record<string, unknown>,
  partial: Map<number, { id: string; name: string; json: string; seedJson?: string }>,
  _toolCalls: ToolCallPart[],
  pushText: (t: string) => void,
  onActivity?: (label: string) => void,
  announced?: Map<number, number>,
  onReasoning?: (chunk: string) => void,
  onToolDelta?: CompletionRequest["onToolDelta"],
): void {
  const type = evt["type"];
  if (type === "content_block_start") {
    const block = evt["content_block"] as Record<string, unknown> | undefined;
    const index = evt["index"] as number;
    if (block?.["type"] === "tool_use") {
      const seed = block["input"];
      const seedJson = seed && typeof seed === "object" && Object.keys(seed as object).length
        ? JSON.stringify(seed)
        : "";
      partial.set(index, {
        id: String(block["id"]),
        name: String(block["name"]),
        json: "",
        seedJson,
      });
      onToolDelta?.({ id: String(block["id"]), name: String(block["name"]), index, delta: "" });
      onActivity?.(`preparo ${String(block["name"])}`);
    } else if (block?.["type"] === "thinking") {
      onActivity?.("ragiono…");
      const seme = block["thinking"];
      if (typeof seme === "string" && seme) onReasoning?.(seme);
    }
  } else if (type === "content_block_delta") {
    const delta = evt["delta"] as Record<string, unknown> | undefined;
    const index = evt["index"] as number;
    if (delta?.["type"] === "text_delta") {
      pushText(String(delta["text"]));
    } else if (delta?.["type"] === "thinking_delta") {
      onActivity?.("ragiono…");
      const pezzo = delta["thinking"];
      if (typeof pezzo === "string" && pezzo) onReasoning?.(pezzo);
    } else if (delta?.["type"] === "input_json_delta") {
      const cur = partial.get(index);
      if (cur) {
        const piece = String(delta["partial_json"]);
        cur.json += piece;
        onToolDelta?.({ id: cur.id, name: cur.name, index, delta: piece });
        if (onActivity && announced) {
          const kb = Math.floor(cur.json.length / 2048);
          if (kb > (announced.get(index) ?? 0)) {
            announced.set(index, kb);
            onActivity(`scrivo ${cur.name} · ${Math.round(cur.json.length / 1024)} KB`);
          }
        }
      }
    }
  }
}

function readStopReason(
  evt: Record<string, unknown>,
): ModelTurn["stopReason"] | null {
  if (evt["type"] !== "message_delta") return null;
  const delta = evt["delta"] as Record<string, unknown> | undefined;
  const reason = delta?.["stop_reason"];
  if (reason === "tool_use") return "tool_use";
  if (reason === "max_tokens") return "max_tokens";
  if (reason === "end_turn" || reason === "stop_sequence" || reason === "refusal") return "end";
  return null;
}

function hasUnknownStopReason(evt: Record<string, unknown>): boolean {
  if (evt["type"] !== "message_delta") return false;
  const delta = evt["delta"] as Record<string, unknown> | undefined;
  return delta?.["stop_reason"] !== undefined
    && delta["stop_reason"] !== null
    && readStopReason(evt) === null;
}

function readAnthropicError(evt: Record<string, unknown>): string | null {
  const raw = evt["error"] as Record<string, unknown> | string | undefined;
  if (evt["type"] !== "error" && raw === undefined) return null;
  if (typeof raw === "string") return `Errore provider Anthropic: ${raw}`;
  const kind = String(raw?.["type"] ?? raw?.["code"] ?? "stream_error");
  const message = String(raw?.["message"] ?? evt["message"] ?? "errore streaming senza dettagli");
  return `Errore provider Anthropic (${kind}): ${message}${errorTimingDetail(raw)}${errorTimingDetail(evt)}`;
}

function readUsage(evt: Record<string, unknown>, previous?: ModelTurn["usage"]): ModelTurn["usage"] | undefined {
  const message = evt["message"] as Record<string, unknown> | undefined;
  const usage = (evt["usage"] ?? message?.["usage"]) as Record<string, unknown> | undefined;
  if (!usage) return undefined;
  const cacheRead = usage["cache_read_input_tokens"];
  const cacheWrite = usage["cache_creation_input_tokens"];
  const cacheTtlMs = reportedCacheTtlMs(usage) ?? previous?.cacheTtlMs;
  return {
    inputTokens: Number(usage["input_tokens"] ?? previous?.inputTokens ?? 0),
    outputTokens: Number(usage["output_tokens"] ?? previous?.outputTokens ?? 0),
    ...((cacheRead ?? previous?.cacheReadTokens) !== undefined ? { cacheReadTokens: Number(cacheRead ?? previous?.cacheReadTokens) } : {}),
    ...((cacheWrite ?? previous?.cacheWriteTokens) !== undefined ? { cacheWriteTokens: Number(cacheWrite ?? previous?.cacheWriteTokens) } : {}),
    ...(cacheTtlMs !== undefined ? { cacheTtlMs } : {}),
  };
}
