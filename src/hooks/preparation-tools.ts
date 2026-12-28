import { createToolExecutor, type ToolExecutionHooks } from "../core/tool-executor.js";
import type { ToolContext } from "../core/types.js";
import type { HookHost } from "./scoped.js";
import { withHookFeedback } from "./feedback.js";
import { confirmWithHooks } from "./permission-request.js";

export function preparationToolContext(ctx: ToolContext, host: HookHost | undefined): ToolContext {
  ctx = { ...ctx, confirm: ((original) => (action, detail, signal, origin) => confirmWithHooks(host, original, action, detail, signal ?? ctx.signal, ctx.sessionId, origin))(ctx.confirm) };
  const hooks = (signal: AbortSignal): ToolExecutionHooks => ({
    before: async call => {
      const outcomes = await host?.emit("tool_call", { toolName: call.name, input: call.input, signal }) ?? [];
      const denied = outcomes.find(outcome => outcome.block);
      let updatedInput: Record<string, unknown> | undefined, replaceInput = false;
      for (const outcome of outcomes) if (outcome.updatedInput) { updatedInput = outcome.replaceInput ? { ...outcome.updatedInput } : { ...updatedInput, ...outcome.updatedInput }; replaceInput ||= outcome.replaceInput === true; }
      return { ...(denied ? { block: true, reason: denied.reason } : {}),
        ...(outcomes.some(outcome => outcome.ask) ? { ask: true, permissionHooks: outcomes.filter(outcome=>outcome.ask).map(outcome=>outcome.permissionHook??{event:"PreToolUse",reason:outcome.reason??"L’hook richiede conferma."}) } : {}),
        ...(updatedInput ? { updatedInput, replaceInput } : {}) };
    },
    after: async (call, result) => {
      if (result.isError) result = withHookFeedback(result, await host?.emit("lifecycle", { event: "PostToolUseFailure", data: { toolName: call.name, input: call.input, error: result.output }, signal }) ?? []);
      for (const outcome of await host?.emit("tool_result", { toolName: call.name, input: { ...call.input }, result, signal }) ?? []) if (outcome.result) result = { ...outcome.result, callId: call.id };
      return result;
    },
  });
  return { ...ctx, invokeTool: (call, signal, guard, retainedSignal) => {
    const currentSignal = signal && signal !== ctx.signal ? AbortSignal.any([ctx.signal, signal]) : ctx.signal;
    return createToolExecutor({ ...ctx, signal: currentSignal, ...(retainedSignal ? { retainedSignal } : {}),
    guardToolCall: value => { ctx.guardToolCall?.(value); if (guard && guard !== ctx.guardToolCall) guard(value); },
    }, hooks(currentSignal))(call);
  } };
}
