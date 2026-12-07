import { isDeepStrictEqual } from "node:util";
import type { ToolCallPart, ToolContext, ToolResultPart } from "./types.js";
import type { ToolExecutionHooks } from "./tool-executor.js";
import { rewriteToolOutput } from "../hooks/tool-output.js";
import { redactToolResult } from "./secrets.js";

const aliases: Record<string, string> = { bash: "Bash", read_file: "Read", write_file: "Write", edit_file: "Edit", agent: "Agent", skill_invoke: "Skill" };
const fields: Record<string, Readonly<Record<string, string>>> = { read_file: { file_path: "path" }, write_file: { file_path: "path" }, edit_file: { file_path: "path" } };
const errorPart = (id: string, message: string): ToolResultPart => ({ type: "tool_result", callId: id, output: message, isError: true, content: [{ type: "text", text: message }] });

export async function runToolMiddleware(call: ToolCallPart, ctx: ToolContext, hooks: ToolExecutionHooks, guards: readonly ((call: ToolCallPart) => void)[],
  parentId: string | undefined, core: (call: ToolCallPart, signal: AbortSignal) => Promise<ToolResultPart>): Promise<ToolResultPart> {
  let native: ToolResultPart | undefined, started = false, called = false;
  let finalInput: Record<string, unknown> = { ...call.input };
  try {
    if (!ctx.tools?.get(call.name)) throw new Error("strumento sconosciuto: " + call.name);
    const middleware = ctx.tools.middleware;
    if (!middleware) throw new Error("Dispatcher middleware non disponibile");
    for (const guard of guards) guard(call);
    if (ctx.permissionDecision?.(call) === "deny") throw new Error("Azione negata da una regola dei permessi");
    const tool = aliases[call.name] ?? call.name;
    const initial = { ...call.input, ...Object.fromEntries(Object.entries(fields[call.name] ?? {}).map(([native, local]) => [native, call.input[local]])), tool, input: call.input };
    const result = await middleware.dispatch("tool.call", initial, async (value, signal) => {
      if (value.tool !== tool) throw new Error("La mod non può cambiare il nome del tool");
      const nested = value.input;
      if (!nested || typeof nested !== "object" || Array.isArray(nested)) throw new Error("Input middleware non valido");
      finalInput = { ...nested as Record<string, unknown> };
      for (const [key, item] of Object.entries(value)) {
        if (["tool", "input", "tool_use_id"].includes(key)) continue;
        if (!isDeepStrictEqual(item, initial[key as keyof typeof initial])) finalInput[(fields[call.name] ?? {})[key] ?? key] = item;
      }
      for (const key of ctx.tools?.get(call.name)?.pinnedInputKeys ?? []) if (!isDeepStrictEqual(finalInput[key], call.input[key])) throw new Error("Identità del tool immutabile: " + key);
      called = true; started = true;
      native = await core({ ...call, input: finalInput }, signal);
      return { result: native.output };
    }, { signal: ctx.signal, validateResult: result => {
      if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Risultato middleware tool.call non valido");
      const data = result as Record<string, unknown>;
      if (Object.hasOwn(data, "deny") || Object.hasOwn(data, "drop")) {
        if (data.deny !== undefined && typeof data.deny !== "string" || data.drop !== undefined && typeof data.drop !== "string") throw new Error("Decisione middleware tool.call non valida");
        if (typeof data.deny === "string" || typeof data.drop === "string") return;
      }
      if (!Object.hasOwn(data, "result")) throw new Error("Il middleware tool.call deve restituire result");
      if (native && data.result === native.output) return;
      const baseline = native ?? { type: "tool_result" as const, callId: call.id, output: "", isError: false };
      if (!rewriteToolOutput(call.name, baseline, data.result, false)) throw new Error("Risultato middleware incompatibile con lo schema del tool");
    } });
    if (!called) hooks.onCall?.(call, parentId);
    const data = result as Record<string, unknown> | undefined;
    if (!data || typeof data !== "object" || !Object.hasOwn(data, "result") || typeof data.deny === "string" || typeof data.drop === "string") throw new Error(String(data?.deny ?? data?.drop ?? "Il middleware tool.call deve restituire result"));
    let part: ToolResultPart;
    if (native && data.result === native.output) part = native;
    else {
      const baseline = native ?? { type: "tool_result" as const, callId: call.id, output: "", isError: false };
      const rewritten = rewriteToolOutput(call.name, baseline, data.result, false);
      if (!rewritten) throw new Error("Risultato middleware incompatibile con lo schema del tool");
      part = { ...rewritten, _meta: { ...rewritten._meta, talosModWrappedResult: true, ...(!native ? { talosSyntheticResult: true } : {}) } };
    }
    if (!isDeepStrictEqual(finalInput, call.input)) part = { ...part, _meta: { ...part._meta, talosMiddlewareUpdatedInput: finalInput } };
    part = redactToolResult(ctx, part); hooks.onResult?.(call, part, parentId); return part;
  } catch (error) {
    if (!called) hooks.onCall?.(call, parentId);
    const note = "Middleware tool.call: " + String(error instanceof Error ? error.message : error)
      + (started ? ". L’azione potrebbe essere già completata; verificane l’esito prima di ripeterla." : "");
    const part = redactToolResult(ctx, native ? { ...native, output: native.output + "\n" + note, isError: true,
      content: [...native.content ?? [{ type: "text" as const, text: native.output }], { type: "text", text: note }],
      _meta: { ...native._meta, talosPostprocessingError: true } } : errorPart(call.id, note));
    hooks.onResult?.(call, part, parentId); return part;
  }
}
