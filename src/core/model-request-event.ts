import type { ModelRequestChange, ModelRequestView } from "../extensions/types.js";
import type { HookHost } from "../hooks/scoped.js";
import type { CompletionRequest, Message } from "./types.js";

const ROLES = new Set(["user", "assistant", "tool"]);

function validMessages(value: unknown): value is readonly Message[] {
  return Array.isArray(value) && value.length > 0 && value.every(message => message && ROLES.has(message.role) && Array.isArray(message.content)
    && message.content.every((part: unknown) => part && typeof (part as { type?: unknown }).type === "string"));
}

function accepted(request: CompletionRequest, change: ModelRequestChange): Partial<CompletionRequest> {
  const { system, turnContext, messages, tools, maxTokens, effort } = change;
  const offered = new Map(request.tools.map(tool => [tool.name, tool]));
  return {
    ...(typeof system === "string" ? { system } : {}),
    ...(typeof turnContext === "string" ? { turnContext } : {}),
    ...(validMessages(messages) ? { messages: structuredClone(messages) } : {}),
    ...(Array.isArray(tools) ? { tools: tools.flatMap(tool => {
      const known = offered.get(tool?.name);
      return known ? [{ ...known, ...(typeof tool.description === "string" ? { description: tool.description } : {}) }] : [];
    }) } : {}),
    ...(Number.isInteger(maxTokens) && maxTokens! > 0 ? { maxTokens: Math.min(maxTokens!, request.maxTokens) } : {}),
    ...(typeof effort === "string" ? { effort } : {}),
  };
}

export async function requestSeenByExtensions(host: HookHost | undefined, provider: string, request: CompletionRequest): Promise<CompletionRequest> {
  if (!host?.hasHandlers("model_request")) return request;
  const { model, system, turnContext, messages, tools, maxTokens, effort, sessionId } = request;
  const view: ModelRequestView = structuredClone({ provider, model, system, turnContext, messages, tools, maxTokens, effort, sessionId });
  const outcomes = await host.emit("model_request", view);
  const changes = outcomes.flatMap(outcome => outcome.request ? [accepted(request, outcome.request)] : []);
  if (!changes.some(change => Object.keys(change).length)) return request;
  const { cacheBlocks: _blocks, ...rest } = request;
  return Object.assign({}, rest, ...changes) as CompletionRequest;
}
