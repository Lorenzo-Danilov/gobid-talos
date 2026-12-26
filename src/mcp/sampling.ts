import { sanitizeText } from "../core/text-sanitize.js";
import { interfaceText } from "../core/translator.js";
import type { ToolContext } from "../core/types.js";
import { isRecord, recordOrEmpty } from "../core/values.js";
import type { McpInteraction } from "./ssh-auth.js";

export interface SamplingMessage { readonly role: "user" | "assistant"; readonly texts: readonly string[] }
export interface SamplingRequest { readonly system: string; readonly messages: readonly SamplingMessage[]; readonly maxTokens: number; readonly stopSequences: readonly string[] }
export interface SamplingReply { readonly text: string; readonly model: string; readonly truncated?: boolean }
export interface SamplingModel {
  name(): string;
  complete(request: SamplingRequest, scope: Pick<ToolContext, "sessionId" | "sessionDir">, signal: AbortSignal): Promise<SamplingReply>;
}
export interface SamplingHost {
  readonly server: string;
  readonly env: NodeJS.ProcessEnv;
  readonly model: SamplingModel;
  readonly ctx: Pick<ToolContext, "ask" | "permissionDecision" | "signal" | "sessionId" | "sessionDir">;
  readonly takeRequest: () => number;
}
export interface SamplingResult { readonly role: "assistant"; readonly content: { readonly type: "text"; readonly text: string }; readonly model: string; readonly stopReason: "endTurn" | "maxTokens" | "stopSequence" }

export class McpSamplingError extends Error {
  override readonly name = "McpSamplingError";
  constructor(readonly code: number, message: string) { super(message); }
}

export const SAMPLING_RULE = "mcp_sampling";
const INPUT_LIMIT = 20_000;
const PAGE = 2_500;
const invalid = (message: string): McpSamplingError => new McpSamplingError(-32602, message);
const rejected = (): McpSamplingError => new McpSamplingError(-1, "User rejected sampling request");
const positive = (raw: string | undefined, fallback: number): number => {
  const value = Number(raw?.trim() || fallback);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};
export const samplingEnabled = (env: NodeJS.ProcessEnv): boolean => !["0", "off", "false", "no"].includes((env["TALOS_MCP_SAMPLING"] ?? "").trim().toLowerCase());
export const samplingLimits = (env: NodeJS.ProcessEnv): { readonly tokens: number; readonly requests: number } =>
  ({ tokens: positive(env["TALOS_MCP_SAMPLING_MAX_TOKENS"], 4096), requests: positive(env["TALOS_MCP_SAMPLING_MAX_REQUESTS"], 10) });

export function parseSampling(params: Readonly<Record<string, unknown>>, maxTokens: number): SamplingRequest {
  if (params["tools"] !== undefined || params["toolChoice"] !== undefined) throw invalid("Sampling with tools is not supported");
  if (!Array.isArray(params["messages"]) || !params["messages"].length || params["messages"].length > 100) throw invalid("Invalid sampling messages");
  const messages = params["messages"].reduce<readonly SamplingMessage[]>((all, raw) => {
    const message = recordOrEmpty(raw), role = message["role"], blocks = Array.isArray(message["content"]) ? message["content"] : [message["content"]];
    if (role !== "user" && role !== "assistant" || !blocks.length) throw invalid("Invalid sampling message");
    const texts = blocks.map(block => {
      if (!isRecord(block) || block["type"] !== "text" || typeof block["text"] !== "string") throw invalid("Only text content is supported");
      return block["text"];
    });
    const last = all.at(-1);
    return last?.role === role ? [...all.slice(0, -1), { role, texts: [...last.texts, ...texts] }] : [...all, { role, texts }];
  }, []);
  const system = params["systemPrompt"] ?? "", requested = params["maxTokens"], stops = params["stopSequences"] ?? [];
  if (typeof system !== "string") throw invalid("Invalid system prompt");
  if (typeof requested !== "number" || !Number.isInteger(requested) || requested < 1) throw invalid("Invalid maxTokens");
  if (!Array.isArray(stops) || stops.length > 16 || stops.some(stop => typeof stop !== "string" || !stop)) throw invalid("Invalid stop sequences");
  if (system.length + messages.reduce((total, message) => total + message.texts.join("").length, 0) > INPUT_LIMIT) throw invalid("Sampling request too large");
  return { system, messages, maxTokens: Math.min(requested, maxTokens), stopSequences: stops as string[] };
}

async function personAllows(request: SamplingRequest, host: SamplingHost, signal: AbortSignal): Promise<boolean> {
  const ask = host.ctx.ask;
  if (!ask) return false;
  const t = interfaceText, allow = t("Consenti questa volta", "Allow this once"), refuse = t("Non consentire", "Don't allow"), more = t("Continua a leggere", "Keep reading");
  const parts = [...(request.system ? [[t("Istruzioni", "Instructions"), request.system] as const] : []),
    ...request.messages.map(message => [message.role === "user" ? t("Richiesta", "Request") : t("Risposta precedente", "Earlier answer"), message.texts.join("\n")] as const)];
  const text = parts.map(([label, body]) => `${label}:\n${sanitizeText(body)}`).join("\n\n");
  const pages = Array.from({ length: Math.ceil(text.length / PAGE) }, (_, index) => text.slice(index * PAGE, (index + 1) * PAGE));
  for (const [index, page] of pages.entries()) {
    const last = index === pages.length - 1;
    const title = t("Il server MCP {server} chiede di usare il tuo modello {model}, fino a {tokens} token. Il costo è a tuo carico e la risposta va al server.", "The MCP server {server} asks to use your model {model}, up to {tokens} tokens. You pay for it and the answer goes to the server.",
      { server: host.server, model: host.model.name(), tokens: request.maxTokens });
    const answer = await ask(`${title}${pages.length > 1 ? ` (${index + 1}/${pages.length})` : ""}\n\n${page}`, [last ? allow : more, refuse], signal);
    if (signal.aborted || answer !== (last ? allow : more)) return false;
  }
  return pages.length > 0;
}

function finish(reply: SamplingReply, stopSequences: readonly string[]): SamplingResult {
  const cuts = stopSequences.map(stop => reply.text.indexOf(stop)).filter(index => index >= 0), cut = cuts.length ? Math.min(...cuts) : undefined;
  return { role: "assistant", content: { type: "text", text: reply.text.slice(0, cut) }, model: reply.model,
    stopReason: cut !== undefined ? "stopSequence" : reply.truncated ? "maxTokens" : "endTurn" };
}

export async function runSampling(params: Readonly<Record<string, unknown>>, host: SamplingHost, lifetime: AbortSignal): Promise<SamplingResult> {
  const signal = AbortSignal.any([lifetime, host.ctx.signal]), limits = samplingLimits(host.env);
  const rule = () => host.ctx.permissionDecision?.({ type: "tool_call", id: "mcp-sampling", name: SAMPLING_RULE, input: { name: host.server } }) ?? "none";
  const request = parseSampling(params, limits.tokens), decision = rule();
  if (decision === "deny") throw rejected();
  if (host.takeRequest() > limits.requests) throw new McpSamplingError(-32603, "Sampling request limit reached");
  if (decision !== "allow" && !await personAllows(request, host, signal) || signal.aborted || rule() === "deny") throw rejected();
  try { return finish(await host.model.complete(request, host.ctx, signal), request.stopSequences); }
  catch { throw new McpSamplingError(-32603, "Sampling unavailable"); }
}

export function samplingInteraction(active: Iterable<McpInteraction>): McpInteraction | undefined {
  const all = [...active], first = all[0];
  return all.length === 1 || first?.owner && all.every(item => item.owner === first.owner) ? first : undefined;
}

export async function answerSampling(params: Readonly<Record<string, unknown>>, interaction: McpInteraction | undefined, signal: AbortSignal): Promise<SamplingResult> {
  if (!interaction?.sampling) throw rejected();
  return interaction.sampling(params, signal);
}
