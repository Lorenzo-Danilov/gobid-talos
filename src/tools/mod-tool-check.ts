import { toolRuleDecision } from "../core/connector-policy.js";
import type { Tool, ToolCallPart } from "../core/types.js";
import { checkTool } from "../core/tool-check.js";
import { normalizeToolInput } from "./normalize-input.js";

export const modToolCheck: Tool = {
  name: "tool_check", execution: "parallel", description: "Consulta la decisione dichiarativa per un tool senza eseguirlo.",
  _meta: { ui: { visibility: ["app"] } },
  schema: { type: "object", properties: { tool: { type: "string" }, input: { type: "object" } }, required: ["tool", "input"], additionalProperties: false },
  async handler(input, ctx) {
    if (Object.keys(input).some(key => !["tool", "input"].includes(key)) || typeof input.tool !== "string" || !/^[\w.:-]{1,256}$/.test(input.tool)
      || !input.input || typeof input.input !== "object" || Array.isArray(input.input) || JSON.stringify(input.input).length > 128000) throw new Error("Query tool.check non valida");
    const native = ctx.tools?.get(input.tool);
    if (!native || input.tool === "tool_check") return JSON.stringify({ decision: "deny", reason: "Tool non disponibile per la query" });
    const call: ToolCallPart = { type: "tool_call", id: "permission-query", name: input.tool, input: normalizeToolInput(input.input as Record<string, unknown>, native.inputSchema) };
    let decision: "allow" | "ask" | "deny";
    try { (ctx.guardNestedToolCall ?? ctx.guardToolCall)?.(call); const rule = toolRuleDecision(ctx, call); decision = rule === "ask" || rule === "deny" ? rule : "allow"; }
    catch { decision = "deny"; }
    const result = await checkTool(call, ctx, decision, true);
    ctx.signal.throwIfAborted();
    try { (ctx.guardNestedToolCall ?? ctx.guardToolCall)?.(call); }
    catch { return JSON.stringify({ decision: "deny", reason: "Vincolo nativo del tool" }); }
    const current = toolRuleDecision(ctx, call);
    if (current === "deny") return JSON.stringify({ decision: "deny", reason: "Regola nativa dei permessi" });
    if (current === "ask" && result.decision === "allow") return JSON.stringify({ decision: "ask" });
    return JSON.stringify(result);
  },
};
