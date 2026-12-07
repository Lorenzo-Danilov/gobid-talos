import type { MiddlewareData, MiddlewareNext } from "../extensions/middleware.js";
import { managedConnectorDecision } from "./connector-policy.js";
import { isDeepStrictEqual } from "node:util";
import type { ToolCallPart, ToolContext } from "./types.js";

export interface ToolCheckResult { readonly decision: "allow" | "ask" | "deny"; readonly reason?: string }
export function validateToolCheck(value: unknown): asserts value is ToolCheckResult {
  const result = value as Record<string, unknown> | undefined;
  if (!result || typeof result !== "object" || Array.isArray(result) || (typeof result.decision !== "string" || !["allow", "ask", "deny"].includes(result.decision))
    || ["reason", "rule", "hook", "setting"].some(key => result[key] !== undefined && (typeof result[key] !== "string" || (result[key] as string).length > 16000))) throw new Error("Risultato tool.check non valido");
}

export async function checkTool(call: ToolCallPart, ctx: ToolContext, decision: ToolCheckResult["decision"], query = false): Promise<ToolCheckResult> {
  const registry = ctx.tools?.middleware;
  const managed = managedConnectorDecision(ctx, call);
  if (managed === "deny") decision = "deny";
  else if (managed === "ask" && decision !== "deny") decision = "ask";
  const baseline: ToolCheckResult = { decision };
  if (!registry?.has("tool.check")) return baseline;
  const tool = ctx.tools?.get(call.name);
  const input = { tool: call.name, input: call.input, ...(!query ? { tool_use_id: call.id } : {}),
    ...(managed === "ask" ? { ceiling: "ask" } : {}),
    ...(ctx.kingdom?.self ? { agentId: ctx.kingdom.self } : {}), ...(tool?.annotations?.readOnlyHint === true ? { isReadOnly: true } : {}) };
  const origin = registry.currentOrigin();
  const result = await registry.dispatch("tool.check", input, async final => {
    if (!isDeepStrictEqual(final, input)) throw new Error("Identità tool.check immutabile");
    return baseline;
  }, { signal: ctx.signal, validateResult: validateToolCheck,
    ...(origin.tier !== "core" ? { reentryPlugin: origin.plugin } : {}) });
  ctx.signal.throwIfAborted();
  validateToolCheck(result);
  if (ctx.tools?.get(call.name) !== tool) throw new Error("Tool cambiato durante tool.check");
  const latest = managedConnectorDecision(ctx, call);
  if (latest === "deny") return { decision: "deny", reason: "Connector negato dalla policy gestita" };
  if (latest === "ask" && result.decision === "allow") return { decision: "ask" };
  if (decision === "deny") return baseline;
  if (decision === "ask" && result.decision === "allow") return baseline;
  return { decision: result.decision, ...(typeof result.reason === "string" ? { reason: result.reason } : {}) };
}

export function pinToolCheckContinuation(input: MiddlewareData, next: MiddlewareNext): MiddlewareNext {
  return Object.assign((final: MiddlewareData) => {
    if (!isDeepStrictEqual(final, input)) throw new Error("Identità tool.check immutabile");
    return next(final);
  }, next);
}
