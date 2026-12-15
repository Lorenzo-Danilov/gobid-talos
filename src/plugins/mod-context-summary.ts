import { estimateMessagesTokens, estimateToolDefinitionTokens } from "../core/compaction.js";
import type { ToolContext, Usage } from "../core/types.js";
import { estimateTokens } from "../core/token-estimate.js";

export interface ContextCategory { name: string; tokens: number; color: string; kind: "used" | "free" | "buffer" | "deferred"; isDeferred: boolean }

export function modContextSummary(ctx: ToolContext, window: number, columns: number, last?: Usage, measured?: {system:number;tools:number;messages:number;total:number}) {
  const context = ctx.modelContext;
  if (!context) throw new Error("Contesto della conversazione non disponibile per il breakdown");
  const loaded = ctx.tools?.defs?.() ?? [], deferred = ctx.tools?.catalog() ?? [];
  const system = measured?.system??estimateTokens(context.system), tools = measured?.tools??estimateToolDefinitionTokens(loaded);
  const reported = last ? last.inputTokens + (last.cacheReadTokens ?? 0) + (last.cacheWriteTokens ?? 0) : undefined;
  const messages = measured?.messages??(reported === undefined ? estimateMessagesTokens(context.messages) : Math.max(0, reported - system - tools));
  const totalTokens = measured?.total??system + tools + messages;
  const reserve = context.compaction?.enabled ? Math.max(0, Math.min(window, context.compaction.reserveTokens)) : 0;
  const categories: ContextCategory[] = [
    { name: "System prompt and instructions", tokens: system, color: "promptBorder", kind: "used", isDeferred: false },
    { name: "Tools", tokens: tools, color: "permission", kind: "used", isDeferred: false },
    { name: "Messages", tokens: messages, color: "text", kind: "used", isDeferred: false },
    { name: "Deferred tools", tokens: estimateToolDefinitionTokens(deferred), color: "inactive", kind: "deferred", isDeferred: true },
    { name: "Free space", tokens: Math.max(0, window - totalTokens - reserve), color: "inactive", kind: "free", isDeferred: false },
    { name: "Autocompact buffer", tokens: Math.min(reserve, Math.max(0, window - totalTokens)), color: "permission", kind: "buffer", isDeferred: false },
  ];
  const width = columns < 80 ? 5 : window >= 1_000_000 ? 20 : 10, count = width * 10;
  const rows = categories.filter(row => !row.isDeferred && row.tokens > 0);
  const squares = Array.from({ length: count }, (_, index) => {
    const at = index * window / count;
    let offset = 0;
    const row = rows.find(row => { const start = offset; offset += row.tokens; return at >= start && at < offset; }) ?? categories[4]!;
    return { color: row.color, categoryName: row.name, tokens: row.tokens, percentage: window ? row.tokens / window * 100 : 0,
      isFilled: row.kind !== "free", squareFullness: row.kind === "free" ? 0 : Math.max(0, Math.min(1, (offset - at) / (window / count))) };
  });
  return { categories, totalTokens, maxTokens: window, rawMaxTokens: window, autocompactSource: context.window ? "settings" : "model-default",
    percentage: window ? Math.round(totalTokens / window * 100) : 0,
    gridRows: Array.from({ length: 10 }, (_, index) => squares.slice(index * width, (index + 1) * width)), model: context.model,
    memoryFiles: [...new Map((context.sources?.memoryFiles??[]).map(file=>[file.path,{path:file.path,type:file.type,tokens:estimateTokens(file.text)}])).values()], mcpTools: [...loaded.map(tool => ({ tool, isLoaded: true })), ...deferred.map(tool => ({ tool, isLoaded: false }))]
      .filter(({ tool }) => tool.name.startsWith("mcp__")).map(({ tool, isLoaded }) => ({ name: tool.name, serverName: tool.name.split("__")[1] ?? "", tokens: estimateToolDefinitionTokens([tool]), isLoaded })),
    agents: (context.sources?.agents??[]).map(agent=>({agentType:agent.agentType,source:agent.source,tokens:estimateTokens(agent.text)})), isAutoCompactEnabled: context.compaction?.enabled ?? false,
    measurement:{kind:measured?"provider":"estimate",requests:0},
    apiUsage: last ? { input_tokens: last.inputTokens, output_tokens: last.outputTokens,
      cache_creation_input_tokens: last.cacheWriteTokens ?? 0, cache_read_input_tokens: last.cacheReadTokens ?? 0 } : null,
  };
}
