import type { ExtensionContext } from "../extensions/types.js";
import type { Message, ToolContext, ToolResultPart } from "../core/types.js";
import { TALOS_VERSION } from "../core/version.js";
import { contextWindowFor, estimateMessagesTokens } from "../core/compaction.js";
import { readSessionUsage } from "../core/session-usage.js";
import { modContextSummary } from "./mod-context-summary.js";
import { repoRoot, runGit } from "../gobidgroup/worktree.js";
import { estimateTokens } from "../core/token-estimate.js";

const names: Record<string, string> = { read_file: "Read", write_file: "Write", edit_file: "Edit", bash: "Bash", agent: "Agent" };
export function modSessionMessages(messages: readonly Message[]) {
  const results = new Map<string, ToolResultPart>();
  for (const message of messages) for (const part of message.content) if (part.type === "tool_result") results.set(part.callId, part);
  return messages.filter(message => message.role !== "system").slice(-4096).map(message => ({
    role: message.role === "assistant" ? "assistant" : "user",
    text: message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n"),
    toolUses: message.content.flatMap(part => {
      if (part.type !== "tool_call") return [];
      const result = results.get(part.id);
      return [{ tool_use_id: part.id, tool: names[part.name] ?? part.name, input: structuredClone(part.input),
        ...(result ? { result: structuredClone(result.structuredContent ?? result.output), text: result.output, ...(result.isError ? { isError: true } : {}) } : {}) }];
    }),
    ...(message.content.some(part => part.type === "tool_result") ? { toolResults: message.content.flatMap(part => part.type === "tool_result"
      ? [{ tool_use_id: part.callId, text: part.output, isError: part.isError, result: structuredClone(part.structuredContent ?? part.output) }] : []) } : {}),
  }));
}

export function createModSession(ctx: ExtensionContext, current: () => ToolContext | undefined, sessionId: () => string,fullUsage?: (options:Record<string,unknown>)=>Promise<unknown>) {
  const history = () => current()?.sessionMessages?.() ?? current()?.modelContext?.messages ?? ctx.sessionManager.getBranch().map(node => node.message);
  return {
    cwd: () => current()?.cwd ?? ctx.cwd,
    root: () => current()?.cwd ?? ctx.cwd,
    id: sessionId,
    model: () => { const model = current()?.modelContext?.model; if (!model) throw new Error("Modello della sessione non disponibile nell’host"); return model; },
    turns: () => history().filter(message => message.role === "user" && !message.isMeta && message.origin?.kind !== "plugin").length,
    messages: () => modSessionMessages(history()),
    surfaces: () => ctx.mode === "tui" ? ["terminal"] : [],
    surface: () => ctx.mode === "tui" ? "terminal" : null,
    version: () => ({ version: TALOS_VERSION, ...(/^\d+\.\d+\.\d+/.test(TALOS_VERSION) ? { base: TALOS_VERSION } : {}) }),
    repo: async () => {
      const cwd = current()?.cwd ?? ctx.cwd, root = await repoRoot(cwd); if (!root) return null;
      const remote = await runGit(cwd, ["remote", "get-url", "--push", "origin"]);
      const url = remote.code ? null : remote.stdout.trim().replace(/^(https?:\/\/)[^/@]+@/i, "$1");
      const match = url?.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/i);
      const internal = match?.[1]?.toLowerCase() === "gobidgroup/gobidgroup-talos";
      return { root, remote: url, internal, name: internal ? match![1] : null };
    },
    usage: (options: Record<string, unknown> = {}) => {
      if (Object.keys(options).some(key => !["columns", "breakdown"].includes(key)) || options.breakdown !== undefined && !["summary","full"].includes(String(options.breakdown))
        || options.columns !== undefined && (!Number.isInteger(options.columns) || Number(options.columns) < 1 || Number(options.columns) > 1000)) throw new Error("Breakdown token richiesto non disponibile: usare summary per le stime locali");
      if(options.breakdown==="full"){if(!fullUsage)throw new Error("Breakdown full non disponibile nel client");return fullUsage(options);}
      const active = current(), fallback = ctx.getContextUsage();
      const window = active?.modelContext ? contextWindowFor(active.modelContext.model, active.modelContext.window) : fallback.window;
      const records = active?.sessionDir && active.sessionId ? readSessionUsage(active.sessionDir, active.sessionId).records : [];
      const last = [...records].reverse().find(record => record.usage && record.purpose!=="auxiliary" && record.purpose!=="compaction" && (!active?.modelContext || record.model===active.modelContext.model || record.providerId+"/"+record.model===active.modelContext.model))?.usage;
      const tokens = last ? last.inputTokens + (last.cacheReadTokens ?? 0) + (last.cacheWriteTokens ?? 0)
        : active?.modelContext ? estimateTokens(active.modelContext.system) + estimateMessagesTokens(active.modelContext.messages) : fallback.tokens;
      const limits = [...records].reverse().find(record => record.limits && (!active?.modelContext?.model.includes("/") || record.providerId === active.modelContext.model.split("/")[0]))?.limits?.windows ?? [];
      const priced = records.filter(record => record.usage);
      return { context: { window, tokens,measurement:last?"reported":"estimate", ...(options.breakdown === "summary" && active ? { breakdown: modContextSummary(active, window, Number(options.columns ?? 80), last) } : {}),
        ...(window > 0 ? { percent: Math.min(100, Math.round(tokens / window * 100)) } : {}) },
        rateLimits: limits.flatMap(limit => typeof limit.utilization === "number" && Number.isFinite(limit.utilization) ? [{ kind: limit.id,
          percentUsed: Math.round(limit.utilization * 1000) / 10,
          ...(typeof limit.resetAt === "number" && Number.isFinite(limit.resetAt) && Math.abs(limit.resetAt) < 8640000000000000 ? { resetsAt: new Date(limit.resetAt).toISOString() } : {}) }] : []),
        ...(priced.length && priced.every(record => typeof record.usage?.costUsd === "number" && Number.isFinite(record.usage.costUsd))
          ? { cost: { usd: priced.reduce((sum, record) => sum + record.usage!.costUsd!, 0) } } : {}),
      };
    },
  };
}
