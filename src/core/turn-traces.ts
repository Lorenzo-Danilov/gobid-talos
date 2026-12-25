import { randomBytes } from "node:crypto";
import { flushOtlp, otlpAttributes as attributes, otlpTarget, sendOtlp, type OtlpAttributes as Attributes, type OtlpTarget as TraceTarget } from "./otlp-export.js";
import type { AgentEvent, EventSink } from "./types.js";
import { TALOS_VERSION } from "./version.js";

type Span = Readonly<Record<string, unknown>>;

export interface TracedTurn { readonly sessionId: string; readonly model: string; readonly agent?: string }
export interface TurnTrace { readonly sink: EventSink; finish(error?: unknown): void }

const SPAN_INTERNAL = 1, SPAN_CLIENT = 3, STATUS_ERROR = 2;

export const traceTarget = (env: NodeJS.ProcessEnv): TraceTarget | undefined => otlpTarget(env, "traces");
export const flushTraces = flushOtlp;

function send(target: TraceTarget, spans: readonly Span[]): void {
  sendOtlp(target, { resourceSpans: [{ resource: { attributes: attributes(target.resource) }, scopeSpans: [{ scope: { name: "talos", version: TALOS_VERSION }, spans }] }] });
}

export function traceTurn(env: NodeJS.ProcessEnv, turn: TracedTurn, sink: EventSink): TurnTrace {
  const target = traceTarget(env);
  if (!target) return { sink, finish: () => {} };
  const traceId = randomBytes(16).toString("hex"), root = randomBytes(8).toString("hex"), startedAt = Date.now();
  const spans: Span[] = [], tools = new Map<string, { readonly name: string; readonly at: number }>();
  const conversation = { "gen_ai.conversation.id": turn.sessionId, "gen_ai.agent.name": turn.agent ?? "talos" };
  let finished = false;
  const span = (name: string, kind: number, from: number, to: number, values: Attributes, failure?: string, own?: string): void => {
    spans.push({ traceId, spanId: own ?? randomBytes(8).toString("hex"), ...(own ? {} : { parentSpanId: root }), name, kind,
      startTimeUnixNano: `${from}000000`, endTimeUnixNano: `${Math.max(from, to)}000000`,
      attributes: attributes({ ...conversation, ...values, "error.type": failure }), ...(failure ? { status: { code: STATUS_ERROR } } : {}) });
  };
  const closeTool = (id: string, failure?: string): void => {
    const tool = tools.get(id);
    if (!tool || !tools.delete(id)) return;
    span(`execute_tool ${tool.name}`, SPAN_INTERNAL, tool.at, Date.now(), { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": tool.name, "gen_ai.tool.call.id": id }, failure);
  };
  const observe = (event: AgentEvent): void => {
    if (event.type === "tool_call" && !tools.has(event.call.id)) tools.set(event.call.id, { name: event.call.name, at: Date.now() });
    else if (event.type === "tool_result") closeTool(event.result.callId, event.result.isError ? "tool_error" : undefined);
    else if (event.type === "usage") {
      const { record } = event, usage = record.usage;
      span(`chat ${record.model}`, SPAN_CLIENT, record.requestStartedAt ?? record.at, record.at, { "gen_ai.operation.name": "chat", "gen_ai.provider.name": record.providerId,
        "gen_ai.request.model": record.model, "gen_ai.usage.input_tokens": usage?.inputTokens, "gen_ai.usage.output_tokens": usage?.outputTokens,
        "gen_ai.usage.cache_read.input_tokens": usage?.cacheReadTokens, "talos.cost_usd": usage?.costUsd });
    }
  };
  return {
    sink: event => { observe(event); return sink(event); },
    finish(error) {
      if (finished) return;
      finished = true;
      const failure = error === undefined ? undefined : error instanceof Error ? error.name : "error";
      for (const id of [...tools.keys()]) closeTool(id, "interrupted");
      span("invoke_agent talos", SPAN_INTERNAL, startedAt, Date.now(), { "gen_ai.operation.name": "invoke_agent", "gen_ai.request.model": turn.model }, failure, root);
      send(target, spans);
    },
  };
}
