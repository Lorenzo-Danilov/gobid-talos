import { randomUUID } from "node:crypto";
import type { Tool, ToolContext } from "../core/types.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { nativeCall, protocolCatalog, protocolError } from "./protocol-catalog.js";
import { contractStillValid, knownRevision, recordRevision } from "./contract-ledger.js";

const RECURSIVE = new Set(["execute", "run_program", "tool_invoke"]);

function plainStepsCall(name: string, args: Record<string, unknown> | undefined): boolean {
  return name === "computer_batch" && !!args && Array.isArray(args["steps"]) && args["reactive_stream"] === undefined;
}

export const executeTool: Tool = {
  name: "execute",
  description: "Execute a known contract using the revision returned by resolve. mode=call invokes tool(args) "
    + "directly without a JS kernel; prefer it for shell scripts and file edits. mode=program runs async JavaScript with tools, state, console and return "
    + "in a persistent kernel; await all operations, return only useful output. background=true detaches it (own kernel, up to 2 h) and returns an id for bash_output. Tools return text; "
    + "tools.$result(name,args) preserves structuredContent/content/isError. Native-only tools must be called "
    + "directly. Pass scripts and multiline text in data, read via tools.$data, instead of embedding them in code. "
    + "A revision stays valid for every tool whose contract has not changed since; stale_contract means that tool changed: "
    + "resolve it again and never replay completed effects blindly.",
  schema: { type: "object", properties: {
    mode: { type: "string", enum: ["call", "program"] }, revision: { type: "string" },
    tool: { type: "string" }, args: { type: "object" }, code: { type: "string" },
    data: { type: "object", description: "Program input as JSON, available at tools.$data; keeps scripts/text out of JavaScript string literals" },
    timeout_s: { type: "number" }, reset: { type: "boolean" }, background: { type: "boolean" },
  }, required: ["mode", "revision"], additionalProperties: false },
  handler: async (input, ctx) => {
    if (ctx.signal.aborted) return protocolError("cancelled", "Execution cancelled.");
    if (!ctx.tools) return protocolError("unavailable", "Tool registry unavailable.");
    const registry = ctx.tools;
    const revision = input["revision"];
    const sessionDir = ctx.sessionDir;
    const mode = input["mode"];
    const stale = () => protocolError("stale_contract", "Resolve the needed contracts before execution. No operation started.",
      { revision: recordRevision(registry, sessionDir) });
    if (typeof revision !== "string" || !knownRevision(registry, revision, sessionDir)) return stale();
    if (mode === "call" && typeof input["tool"] === "string" && registry.get(input["tool"])
      && !contractStillValid(registry, revision, input["tool"], sessionDir)) return stale();
    const fields = mode === "call" ? ["mode", "revision", "tool", "args"] : ["mode", "revision", "code", "data", "timeout_s", "reset", "background"];
    if (Object.keys(input).some(key => !fields.includes(key))) {
      return protocolError("invalid_input", mode === "call"
        ? "Tool arguments belong inside args; call accepts only mode, revision, tool and args. No operation started."
        : "program accepts only mode, revision, code, data, timeout_s, reset and background. No operation started.");
    }
    const check = (name: string, args?: Record<string, unknown>): string | undefined => {
      if (!contractStillValid(registry, revision, name, sessionDir)) return `stale_contract: the ${name} contract changed; resolve it again; earlier operations may already have completed`;
      const tool = registry.get(name);
      if (!tool || !protocolCatalog(registry).tools.has(name)) return `unavailable: ${name}`;
      if (nativeCall(tool) && !plainStepsCall(name, args)) return `native_required: call ${name} directly`;
      return undefined;
    };
    const guarded: ToolContext = { ...ctx, guardToolCall: call => {
      ctx.guardToolCall?.(call);
      const problem = check(call.name, call.input as Record<string, unknown> | undefined);
      if (problem) throw new Error(problem);
    } };
    if (mode === "call") {
      if (typeof input["tool"] !== "string" || !input["tool"].trim() || input["code"] !== undefined || input["data"] !== undefined
        || input["args"] !== undefined && (input["args"] === null || typeof input["args"] !== "object" || Array.isArray(input["args"]))) {
        return protocolError("invalid_input", "call requires a tool name and object args; code and data belong to program mode.");
      }
      const name = input["tool"].trim();
      if (RECURSIVE.has(name)) return protocolError("invalid_input", "Use program mode for code; do not nest execution wrappers.");
      const error = check(name, (input["args"] ?? {}) as Record<string, unknown>);
      if (error) return protocolError("unavailable", error);
      return invokeToolCall({ type: "tool_call", id: "exec-" + randomUUID(), name,
        input: (input["args"] ?? {}) as Record<string, unknown> }, guarded);
    }
    if (mode !== "program" || typeof input["code"] !== "string" || !input["code"].trim()
      || input["tool"] !== undefined || input["args"] !== undefined) {
      return protocolError("invalid_input", "program requires nonempty code; tool and args belong to call mode.");
    }
    const error = check("run_program");
    if (error) return protocolError("unavailable", error);
    return invokeToolCall({ type: "tool_call", id: "exec-" + randomUUID(), name: "run_program",
      input: { code: input["code"], data: input["data"], timeout_s: input["timeout_s"], reset: input["reset"], background: input["background"] } }, guarded);
  },
};
