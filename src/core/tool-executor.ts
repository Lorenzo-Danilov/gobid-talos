import {hookPermissionPrompt,hookPermissionText} from "./hook-permission-prompt.js";
import {runAgentSpawn} from "./agent-spawn.js";
import { toolRuleDecision, managedConnectorDecision } from "./connector-policy.js";
import { checkTool, type ToolCheckResult } from "./tool-check.js";
import { normalizedToolDocuments } from "./tool-documents.js";
import { normalizedToolMedia } from "./tool-result-media.js";
import { mcpImageFilesEnabled, mcpImageNote, saveMcpImages } from "./mcp-image-files.js";
import { isDeepStrictEqual } from "node:util";
import { redactToolResult } from "./secrets.js";
import type { ToolCallPart, ToolContext, ToolResultPart } from "./types.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../mcp/protocol.js";
import { normalizeToolInput } from "../tools/normalize-input.js";
import { canonicalToolCall } from "../tools/input-aliases.js";
import { runToolMiddleware } from "./tool-middleware.js";
import { cleanRefusalNote, refusalNoteOf, withRefusalNote } from "./refusal-note.js";
import { brokenToolArgsMessage } from "./tool-args-integrity.js";

export interface ToolExecutionHooks {
  readonly before?: (call: ToolCallPart) => Promise<{ readonly block?: boolean; readonly ask?: boolean; readonly reason?: string; readonly permissionHooks?: readonly import("./types.js").HookPermissionSource[]; readonly updatedInput?: Record<string, unknown>; readonly replaceInput?: boolean } | void>;
  readonly after?: (call: ToolCallPart, result: ToolResultPart) => Promise<ToolResultPart>;
  readonly finalize?: (call: ToolCallPart, result: ToolResultPart) => ToolResultPart;
  readonly onCall?: (call: ToolCallPart, parentId?: string) => void;
  readonly onResult?: (call: ToolCallPart, result: ToolResultPart, parentId?: string) => void;
  readonly onOutput?: (call: ToolCallPart, chunk: string) => void;
}

export type ToolExecutor = (call: ToolCallPart) => Promise<ToolResultPart>;

export function createToolExecutor(ctx: ToolContext, hooks: ToolExecutionHooks = {}): ToolExecutor {
  const execute = async (call: ToolCallPart, parentId?: string, depth = 0, signal = ctx.signal,
    guards: readonly ((call: ToolCallPart) => void)[] = ctx.guardToolCall ? [ctx.guardToolCall] : [], middlewareCore = false,agentSpawnCore=false): Promise<ToolResultPart> => { let refusal = ""; const noteRefusal = (text: string): void => { refusal = cleanRefusalNote(text); };
    return hookToolContext.run({ ...ctx, signal, noteRefusal, currentToolCall: () => call,
      revalidatePermissionCall: () => { for (const guard of guards) guard(call); if (toolRuleDecision(ctx, call) === "deny") throw new Error("Permessi aggiornati: azione ora negata"); signal.throwIfAborted(); } }, async () => {
    const canonical = (target: ToolCallPart): ToolCallPart => canonicalToolCall(target, name => ctx.tools?.get(name)?.inputSchema);
    call = canonical(call);
    const pinned = (ctx.tools?.get(call.name)?.pinnedInputKeys ?? []).map(key => [key, structuredClone(call.input[key])] as const);
    if (!middlewareCore && ctx.tools?.middleware?.has("tool.call")) return runToolMiddleware(call, { ...ctx, signal }, hooks, guards, parentId,
      (updated, bound) => execute(updated, parentId, depth, AbortSignal.any([signal, bound]), guards, true,agentSpawnCore));
    if(!agentSpawnCore&&call.name==='agent'&&ctx.tools?.middleware?.has('agent.spawn')){
      let called=false;const result=await runAgentSpawn(call,{...ctx,signal},guards,(updated,bound)=>{called=true;return execute(updated,parentId,depth,AbortSignal.any([signal,bound]),guards,true,true);});
      if(!called){hooks.onCall?.(call,parentId);hooks.onResult?.(call,result,parentId);}return result;
    }
    hooks.onCall?.(call, parentId);
    toolNotices.begin(call.id);
    const originalInput = structuredClone(call.input);
    let inputUpdated = false;
    let argsRetry = false;
    let result: ToolResultPart;
    try {
      for (let authorizationRewrites = 0; ; authorizationRewrites++) {
      if (signal.aborted) throw new Error("chiamata annullata prima dell'esecuzione");
      if (depth > 16) throw new Error("limite di annidamento dei tool raggiunto");
      const gate = await hooks.before?.(call);
      if (gate?.updatedInput) { call = { ...call, input: gate.replaceInput ? { ...gate.updatedInput } : { ...call.input, ...gate.updatedInput } }; inputUpdated = true; }
      if (gate?.block) throw new Error("bloccato dall'estensione" + (gate.reason ? ": " + gate.reason : ""));
      if (call.inputDegenerate) throw new Error(
        call.inputDegenerate + ". La chiamata non e' stata eseguita. Riscrivi gli argomenti senza quella sequenza: "
        + "se il contenuto e' lungo, scrivilo in piu' parti (write_file con append=true).",
      );
      if (call.inputTruncatedChars) { argsRetry = true; throw new Error(brokenToolArgsMessage(call)); }
      const tool = ctx.tools?.get(call.name);
      if (!tool) throw new Error("strumento sconosciuto: " + call.name);
      call = canonical(call);
      call = { ...call, input: normalizeToolInput(call.input, tool.inputSchema) };
      for (const [key, value] of pinned) if (!isDeepStrictEqual(value, call.input[key])) throw new Error("Identità del tool immutabile: " + key);
      for (const guard of guards) guard(call);
      const initialRule = toolRuleDecision(ctx, call);
      const baseline = initialRule === "ask" || initialRule === "deny" ? initialRule : "allow";
      const verdict: ToolCheckResult = call.name === "tool_check" ? { decision: baseline } : await checkTool(call, { ...ctx, signal }, baseline);
      signal.throwIfAborted();
      for (const guard of guards) guard(call);
      if (ctx.tools?.get(call.name) !== tool) throw new Error("Tool cambiato durante tool.check");
      let rule = toolRuleDecision(ctx, call);
      if (initialRule === "deny") throw new Error("Azione negata da una regola dei permessi");
      if (verdict.decision === "deny") throw new Error(verdict.reason ?? "Azione negata da tool.check");

      if (rule === "deny") throw new Error("Azione negata da una regola dei permessi");
      let hookApproved=false;const hookRule=rule;
      if(gate?.ask){
        const prompt={...hookPermissionPrompt(call,gate.permissionHooks?.length?gate.permissionHooks:[{event:"PreToolUse",reason:gate.reason??"L’hook richiede conferma."}]),...(ctx.kingdom?.self?{agent:ctx.kingdom.self}:{})};
        if(!await ctx.confirm("hook_permission_request",hookPermissionText(prompt),signal,{agent:ctx.kingdom?.self??"Talos",action:call.name,permission:prompt}))throw new Error("Hook: conferma negata");
        signal.throwIfAborted();for(const guard of guards)guard(call);
        if(ctx.tools?.get(call.name)!==tool||toolRuleDecision(ctx,call)==="deny")throw new Error("Tool o permessi cambiati durante la conferma dell’hook");
        hookApproved=true;
      }
      if (verdict.decision === "ask" && rule !== "ask" && !await ctx.confirm("hook_permission_request", `${call.name}\n${verdict.reason ?? "Conferma richiesta da tool.check"}\n${JSON.stringify(call.input)}`, signal)) throw new Error("tool.check: conferma negata");
      rule = toolRuleDecision(ctx, call);
      if (rule === "deny") throw new Error("Permessi aggiornati: azione ora negata");
      if (rule === "ask" && (!hookApproved||hookRule!=="ask") && !await ctx.confirm("permission_rule_ask", `${call.name}\n${JSON.stringify(call.input)}`, signal)) throw new Error("Azione non autorizzata dalla conferma richiesta");
      signal.throwIfAborted();
      if (toolRuleDecision(ctx, call) === "deny") throw new Error("Permessi aggiornati: azione ora negata");
      for (const guard of guards) guard(call);
      if (ctx.tools?.get(call.name) !== tool) throw new Error("Tool cambiato durante la conferma");
      let managedApproved = rule === "ask";
      const ensureConnectorPermission = async (target: ToolCallPart) => {
        if (target.name !== call.name || !isDeepStrictEqual(target.input, call.input)) throw new Error("Contesto autorizzazione connector diverso dalla chiamata");
        signal.throwIfAborted();
        if (ctx.tools?.get(call.name) !== tool) throw new Error("Connector sostituito durante il consenso");
        for (const guard of guards) guard(call);
        if (toolRuleDecision(ctx, call) === "deny") throw new Error("Connector negato dalle regole correnti");
        if (managedConnectorDecision(ctx, call) === "ask" && !managedApproved) {
          if (!await ctx.confirm("permission_rule_ask", `${call.name}\n${JSON.stringify(call.input)}`, signal)) throw new Error("Connector: conferma gestita negata");
          managedApproved = true;
        }
        signal.throwIfAborted();
        if (ctx.tools?.get(call.name) !== tool || toolRuleDecision(ctx, call) === "deny") throw new Error("Connector o policy cambiati durante il consenso");
        for (const guard of guards) guard(call);
      };
      await ctx.beforeMutation?.(call, signal);
      signal.throwIfAborted();
      for (const guard of guards) guard(call);
      if (toolRuleDecision(ctx, call) === "deny" || ctx.tools?.get(call.name) !== tool) throw new Error("Tool o permessi cambiati durante l’autorizzazione della directory");
      let pendingInput: Record<string, unknown> | undefined;
      const runHandler = () => hookToolContext.run({ ...ctx, signal, noteRefusal, currentToolCall: () => call,
        revalidatePermissionCall: () => {
          signal.throwIfAborted();
          if (ctx.tools?.get(call.name) !== tool) throw new Error("Tool cambiato durante la conferma");
          for (const guard of guards) guard(call);
          if (toolRuleDecision(ctx, call) === "deny") throw new Error("Permessi aggiornati: azione ora negata");
        },
        requestPermissionInputUpdate: input => {
          if (!tool.supportsPermissionInputRewrite || authorizationRewrites >= 3) return false;
          pendingInput = structuredClone(input); return true;
        },
      }, () => tool.handler(normalizeToolInput(call.input, tool.inputSchema), {
        ...ctx, signal, guardToolCall: undefined, ensureConnectorPermission,
        guardNestedToolCall: nested => { ctx.guardNestedToolCall?.(nested); for (const guard of guards) guard(nested); },
        get fsRoots() { return ctx.currentFsRoots ? ctx.currentFsRoots() : ctx.fsRoots; },
        ...(hookApproved ? { confirm: (action: string, detail: string, requestSignal?: AbortSignal, origin?: import("./types.js").ConfirmOrigin) => action===call.name?Promise.resolve(!(requestSignal??signal).aborted):ctx.confirm(action,detail,requestSignal??signal,origin) } : {}),
        ...(!gate?.ask && (rule === "allow" || rule === "ask") ? { confirm: (action: string, detail: string, requestSignal?: AbortSignal) => action === call.name ? Promise.resolve(!signal.aborted) : ctx.confirm(action, detail, requestSignal ?? signal) } : {}),
        invokeTool: (nested, nestedSignal, guard) => execute(nested, call.id, depth + 1,
          nestedSignal && nestedSignal !== signal ? AbortSignal.any([signal, nestedSignal]) : signal,
          guard && !guards.includes(guard) ? [...guards, guard] : guards).then(inner => { refusal = refusalNoteOf(inner) || refusal; return inner; }),
        emitToolEvent: (event) => {
          if (event.type === "tool_call") hooks.onCall?.(event.call, call.id);
          else hooks.onResult?.(event.call, event.result, call.id);
        },
        ...(hooks.onOutput ? { onToolOutput: (chunk: string) => { if (chunk && !signal.aborted) hooks.onOutput?.(call, chunk); } } : {}),
      }));
      const runWithMods = () => runToolWithMods(ctx.tools?.middleware, call, signal, runHandler,
        value => typeof value === "string" ? value : JSON.stringify(value));
      const handled = await (inputUpdated && !isDeepStrictEqual(originalInput, call.input) && ctx.tools?.middleware
        ? ctx.tools.middleware.withRewrittenCall(runWithMods) : runWithMods());
      if (pendingInput) {
        if (normalizeMcpToolResult(handled).isError !== true) throw new Error("Il tool non ha rispettato il rifiuto della conferma: nessun replay automatico");
        call = { ...call, input: pendingInput }; inputUpdated = true; continue;
      }
      ctx.afterMutation?.(call);
      const mcp = normalizeMcpToolResult(handled);
      const legacyMedia = typeof handled === "object" && handled !== null && "media" in handled
        ? handled.media : undefined;
      const media = normalizedToolMedia(legacyMedia ?? mcp.content);
      const documents = typeof handled === "object" && handled !== null && "documents" in handled ? normalizedToolDocuments(handled.documents) : undefined;
      const imageFiles = call.name.startsWith("mcp__") && mcpImageFilesEnabled(ctx.env ?? process.env)
        ? saveMcpImages(mcp.content, { toolName: call.name, callId: call.id, sessionId: ctx.sessionId }) : [];
      result = {
        type: "tool_result", callId: call.id,
        output: textFromMcpToolResult(mcp) + mcpImageNote(imageFiles), content: mcp.content, isError: mcp.isError === true,
        ...(mcp.structuredContent ? { structuredContent: mcp.structuredContent } : {}),
        ...(mcp._meta ? { _meta: mcp._meta } : {}),
        ...(media ? { media } : {}),
        ...(documents ? { documents } : {}),
      };
      break;
      }
    } catch (error) {
      const output = (argsRetry ? "da rifare: " : "eccezione: ") + (error instanceof Error ? error.message : String(error));
      result = { type: "tool_result", callId: call.id, output, isError: true, content: [{ type: "text", text: output }],
        ...(argsRetry ? { _meta: { talosArgsRetry: true } } : {}) };
    }
    toolNotices.end(call.id);
    result = withRefusalNote(result, refusal);
    if (inputUpdated) result = { ...result, _meta: { ...result._meta, talosHookUpdatedInput: call.input } };
    try {
      if (hooks.after) result = await hooks.after(call, result);
      result = hooks.finalize?.(call, result) ?? result;
    } catch (error) {
      const note = "Post-elaborazione del risultato fallita: " + (error instanceof Error ? error.message : String(error))
        + ". L'azione potrebbe essere gia' completata: verificane l'esito prima di ripeterla.";
      result = { ...result, isError: true, output: result.output + "\n" + note,
        content: [...(result.content ?? [{ type: "text", text: result.output }]), { type: "text", text: note }],
        _meta: { ...result._meta, talosPostprocessingError: true } };
    }
    result = redactToolResult(ctx, result);
    if (!middlewareCore) hooks.onResult?.(call, result, parentId);
    return result;
  }); };
  return (call) => execute(call);
}

export async function invokeToolCall(call: ToolCallPart, ctx: ToolContext): Promise<ToolResultPart> {
  if (ctx.invokeTool) {
    return ctx.invokeTool(call, ctx.signal, ctx.guardToolCall, ctx.retainedSignal);
  }
  return createToolExecutor(ctx, {
    onCall: (nested) => ctx.emitToolEvent?.({ type: "tool_call", call: nested }),
    onResult: (nested, result) => ctx.emitToolEvent?.({ type: "tool_result", call: nested, result }),
  })(call);
}


import { hookToolContext } from "../hooks/tool-context.js";
import { toolNotices } from "./tool-notices.js";
import { runToolWithMods } from "./mod-native-events.js";
