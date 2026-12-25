import { cachedModelCatalog } from "../providers/models-dev.js";
import { otlpAttributes, otlpTarget, sendOtlp, type OtlpAttributes, type OtlpTarget } from "./otlp-export.js";
import type { SessionUsageRecord } from "./session-usage.js";
import type { AgentEvent, EventSink, Usage } from "./types.js";
import { TALOS_VERSION } from "./version.js";

export interface MeasuredTurn { readonly sessionId: string; readonly model: string; readonly agent?: string }
export interface TurnMetrics { readonly sink: EventSink; finish(error?: unknown): void }
interface Total { readonly labels: OtlpAttributes; readonly value: number }

const DELTA = 1;
const DURATION_BOUNDS = [1, 5, 15, 30, 60, 120, 300, 600, 1800, 3600];
const NAME = /^[\w.:-]{1,80}$/;
const MODEL = /^[\w.:@+-]{1,80}(\/[\w.:@+-]{1,80}){0,2}$/;
const measuring = new Set<string>();

const safeName = (name: string): string => NAME.test(name) ? name : "other";
const safeModel = (model: string): string => MODEL.test(model) ? model : "other";

export const metricsTarget = (env: NodeJS.ProcessEnv): OtlpTarget | undefined => otlpTarget(env, "metrics");

export function estimatedCost(env: NodeJS.ProcessEnv, model: string, usage: Usage): number | undefined {
  const cost = cachedModelCatalog(env).get(model)?.cost, input = cost?.["input"], output = cost?.["output"];
  if (input === undefined || output === undefined) return undefined;
  return (usage.inputTokens * input + usage.outputTokens * output + (usage.cacheReadTokens ?? 0) * (cost?.["cache_read"] ?? input)
    + (usage.cacheWriteTokens ?? 0) * (cost?.["cache_write"] ?? input)) / 1_000_000;
}

function failureKind(message: string): string {
  if (message === "interrotto") return "interrupted";
  if (message.startsWith("Tetto di ")) return "limit_reached";
  if (message.startsWith("Chiamata ripetuta senza progressi")) return "repeated_call";
  return "turn_error";
}

class Totals {
  private readonly totals = new Map<string, Total>();
  add(labels: OtlpAttributes, value: number): void {
    const key = JSON.stringify(labels);
    this.totals.set(key, { labels, value: (this.totals.get(key)?.value ?? 0) + value });
  }
  points(times: Readonly<Record<string, string>>, whole: boolean): readonly unknown[] {
    return [...this.totals.values()].map(({ labels, value }) => ({ ...times, attributes: otlpAttributes(labels), ...(whole ? { asInt: String(value) } : { asDouble: value }) }));
  }
}

export function measureTurn(env: NodeJS.ProcessEnv, turn: MeasuredTurn, sink: EventSink): TurnMetrics {
  const target = metricsTarget(env), scope = `${turn.sessionId}\n${turn.agent ?? ""}`;
  if (!target || measuring.has(scope)) return { sink, finish: () => {} };
  measuring.add(scope);
  const startedAt = Date.now(), tokens = new Totals(), cost = new Totals(), tools = new Totals(), errors = new Totals();
  const running = new Map<string, string>();
  let finished = false, failure: string | undefined;
  const fail = (kind: string): void => { failure = kind; errors.add({ "error.type": kind }, 1); };
  const settle = (id: string, outcome: string): void => {
    const name = running.get(id);
    if (name === undefined) return;
    running.delete(id);
    tools.add({ "gen_ai.tool.name": safeName(name), outcome }, 1);
  };
  const spend = (record: SessionUsageRecord, usage: Usage): void => {
    const labels = { "gen_ai.provider.name": safeName(record.providerId), "gen_ai.request.model": safeModel(record.model) };
    const counts = { input: usage.inputTokens, output: usage.outputTokens, cache_read: usage.cacheReadTokens, cache_write: usage.cacheWriteTokens };
    for (const [type, value] of Object.entries(counts)) if (value) tokens.add({ ...labels, "gen_ai.token.type": type }, value);
    const paid = usage.costUsd ?? estimatedCost(env, record.model, usage);
    if (paid) cost.add({ ...labels, "talos.cost.source": usage.costUsd === undefined ? "estimated" : "reported" }, paid);
  };
  const observe = (event: AgentEvent): void => {
    if (event.type === "tool_call") running.set(event.call.id, event.call.name);
    else if (event.type === "tool_result") settle(event.result.callId, event.result.isError ? "error" : "ok");
    else if (event.type === "usage" && event.record.usage) spend(event.record, event.record.usage);
    else if (event.type === "error") fail(failureKind(event.message));
  };
  return {
    sink: event => { observe(event); return sink(event); },
    finish(error) {
      if (finished) return;
      finished = true; measuring.delete(scope);
      if (error !== undefined) fail(error instanceof Error ? safeName(error.name) : "error");
      for (const id of [...running.keys()]) settle(id, "interrupted");
      const endedAt = Math.max(startedAt, Date.now()), seconds = (endedAt - startedAt) / 1000;
      const times = { startTimeUnixNano: `${startedAt}000000`, timeUnixNano: `${endedAt}000000` };
      const counter = (name: string, unit: string, totals: Totals, whole = true) => {
        const dataPoints = totals.points(times, whole);
        return dataPoints.length ? [{ name, unit, sum: { aggregationTemporality: DELTA, isMonotonic: true, dataPoints } }] : [];
      };
      const bucket = DURATION_BOUNDS.findIndex(bound => seconds <= bound), slot = bucket < 0 ? DURATION_BOUNDS.length : bucket;
      const duration = { name: "talos.turn.duration", unit: "s", histogram: { aggregationTemporality: DELTA, dataPoints: [{ ...times, count: "1", sum: seconds, min: seconds, max: seconds,
        explicitBounds: DURATION_BOUNDS, bucketCounts: [...DURATION_BOUNDS, 0].map((_, index) => index === slot ? "1" : "0"),
        attributes: otlpAttributes({ "gen_ai.request.model": safeModel(turn.model), outcome: failure ?? "completed" }) }] } };
      sendOtlp(target, { resourceMetrics: [{ resource: { attributes: otlpAttributes(target.resource) }, scopeMetrics: [{ scope: { name: "talos", version: TALOS_VERSION }, metrics: [
        ...counter("talos.tokens", "{token}", tokens), ...counter("talos.cost", "USD", cost, false), duration,
        ...counter("talos.tool.calls", "{call}", tools), ...counter("talos.errors", "{error}", errors)] }] }] });
    },
  };
}
