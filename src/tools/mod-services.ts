import {modAgentList,modAgentSpawn} from "./mod-agent-runtime.js";
import { modAgentRegister } from "./mod-agent-register.js";
import { modSessionCount } from "./mod-session-count.js";
import { modModelClassify } from "./mod-model-classify.js";
import { auxiliaryModel } from "../core/mod-model-selection.js";
import { modSessionAppend } from "./mod-session-append.js";
import { modToolCheck } from "./mod-tool-check.js";
import { stat, lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { safeToolPath } from "./builtin.js";
import type { ToolRegistry } from "./registry.js";
import type { PiConfig } from "../core/config.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { trackSessionUsage } from "../core/session-usage.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { modProcessSpawn } from "./mod-process-stream.js";
import { modProcessRun } from "./mod-process.js";
import { modFileChange } from "./mod-file-change.js";
import { modProcessOpen } from "./mod-process-children.js";
import { modelText, modelTextSchema } from "../core/model-text-blocks.js";
import { compiledForkMessages } from "../core/model-fork-context.js";
import { isDeepStrictEqual } from "node:util";
import { registerHttpAuthorization } from "./http-authorization.js";
import { paginate } from "./pagination.js";
import type { Usage } from "../core/types.js";

const MODEL_PROMPT_CHARS = 160_000;
const MAX_CONTINUATIONS = 4;
const CONTINUE_PROMPT = "Continua esattamente da dove ti sei interrotto, senza ripetere nulla e senza preamboli.";
function addUsage(a: Usage | undefined, b: Usage | undefined): Usage | undefined {
  if (!a || !b) return a ?? b;
  const read = (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0), write = (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0);
  return { ...b, inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens,
    ...(a.cacheReadTokens !== undefined || b.cacheReadTokens !== undefined ? { cacheReadTokens: read } : {}),
    ...(a.cacheWriteTokens !== undefined || b.cacheWriteTokens !== undefined ? { cacheWriteTokens: write } : {}) };
}

export function registerModServices(tools: ToolRegistry, providers: () => ProviderRegistry, config: () => PiConfig): void {
  registerHttpAuthorization(tools, providers, config);
  tools.register({ name: "settings_read", description: "Legge le impostazioni pubbliche effettive o una sorgente caricata, senza credenziali provider.", execution: "parallel",
    schema: { type: "object", properties: { source: { type: "string", enum: ["user", "project", "local", "flag", "policy"] } } },
    handler: async (input, ctx) => { if (!ctx.readSettings) throw new Error("Impostazioni della conversazione non disponibili nell’host"); return JSON.stringify(ctx.readSettings(input)); } }, true);
  tools.register(modAgentRegister, true);
  tools.register(modAgentList,true);
  tools.register(modAgentSpawn(providers,()=>config().model),true);
  tools.register(modProcessRun, true);
  tools.register(modFileChange, true);
  tools.register(modProcessOpen, true);
  tools.register(modProcessSpawn, true);
  tools.register(modToolCheck, true);
  tools.register(modSessionAppend, true);
  tools.register(modSessionCount(providers,()=>config().model),true);
  tools.register(modModelClassify(providers, () => config().model), true);
  tools.register({ name: "file_stat", description: "Legge esistenza, tipo, dimensione e modifica di un percorso senza leggerne il contenuto.", execution: "parallel",
    schema: { type: "object", properties: { path: { type: "string" }, resolve: { type: "boolean" } }, required: ["path"] }, handler: async (input, ctx) => {
      if (typeof input.path !== "string" || !input.path.trim() || input.path.length > 4096 || input.path.includes("\0")) throw new Error("Percorso file_stat non valido");
      const path = await safeToolPath(ctx, input.path);
      try {
        const link = await lstat(resolve(ctx.cwd, input.path.replace(/^~(?=[/\\])/, () => homedir())));
        let info = link; try { info = await stat(path); } catch (error) { if (!link.isSymbolicLink() || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        let realPath: string | undefined; if (input.resolve === true) { try { realPath = await realpath(path); } catch { } }
        return JSON.stringify({ exists: true, type: info.isDirectory() ? "directory" : info.isFile() ? "file" : "other",
          kind: info.isDirectory() ? "dir" : info.isFile() ? "file" : "other", size: info.size, mtimeMs: info.mtimeMs,
          isLink: link.isSymbolicLink(), modifiedAt: info.mtime.toISOString(), ...(realPath ? { realPath } : {}) });
      }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return JSON.stringify({ exists: false }); throw error; }
    } }, true);
  tools.register({ name: "model_complete", description: "Richiesta modello separata, senza tool né cronologia implicita, con consenso e consumo registrato.", execution: "serial",
    schema: { type: "object", properties: { prompt: modelTextSchema(MODEL_PROMPT_CHARS), system: modelTextSchema(16000), model: { type: "string" }, fork: { type: "boolean" }, paginate: { type: "boolean" }, timeout_ms: { type: "integer", minimum: 1, maximum: 120000 }, max_tokens: { type: "integer", minimum: 1, maximum: 8192 }, effort: { type: "string", enum: ["", "none", "minimal", "low", "medium", "high", "xhigh", "max"] } }, required: ["prompt"] },
    handler: async (input, ctx) => {
      if (!ctx.sessionId) throw new Error("Richiesta modello senza sessione");
      const prompt = modelText(input.prompt, MODEL_PROMPT_CHARS), system = modelText(input.system ?? "Rispondi alla richiesta. Non hai strumenti disponibili.", 16000);
      if (!prompt.text.trim()) throw new Error("Prompt modello vuoto");
      if ([...(prompt.blocks ?? []), ...(system.blocks ?? [])].filter(block => block.cache).length > 4) throw new Error("Massimo quattro breakpoint cache per richiesta");
      if (input.fork && prompt.blocks) throw new Error("Fork richiede un prompt testuale; breakpoint espliciti disponibili per complete");
      if (input.max_tokens !== undefined && (!Number.isInteger(input.max_tokens) || Number(input.max_tokens) < 1 || Number(input.max_tokens) > 8192)) throw new Error("Limite token modello non valido");
      if (input.timeout_ms !== undefined && (!Number.isInteger(input.timeout_ms) || Number(input.timeout_ms) < 1 || Number(input.timeout_ms) > 120000)) throw new Error("Timeout modello non valido");
      if (input.fork !== undefined && typeof input.fork !== "boolean") throw new Error("Opzione fork modello non valida");
      if (input.fork && (!ctx.modelContext || input.system !== undefined || input.model !== undefined)) throw new Error("Fork richiede contesto della sessione e usa modello e sistema correnti");
      if (input.effort !== undefined && !["", "none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(String(input.effort))) throw new Error("Effort modello non valido");
      const forkSource = input.fork ? structuredClone(ctx.modelContext!) : undefined;
      const context = forkSource ? compiledForkMessages(forkSource) : [];
      const compiled=forkSource?.compiled?.request;
      if(compiled?.sessionId&&compiled.sessionId!==ctx.sessionId)throw Error('La richiesta compilata del fork appartiene a un’altra sessione');
      const current = ctx.modelContext?.model ?? config().model;
      const pick = () => input.fork ? current : input.model !== undefined ? auxiliaryModel(providers(), current, input.model) : current;
      let selected: string; try { selected = pick(); } catch (error) { if (input.fork || input.model === undefined) throw error; selected = ""; }
      let resolved = selected ? providers().resolve(selected) : null;
      if (!resolved && !input.fork && input.model !== undefined) {
        await providers().refreshModels({ force: true, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20000)]) }).catch(() => { ctx.signal.throwIfAborted(); });
        selected = pick(); resolved = providers().resolve(selected);
      }
      if (!resolved) throw new Error("Modello non disponibile: " + selected);
      if (!await ctx.confirm("model_complete", `Richiesta separata al modello ${selected}, massimo ${input.max_tokens ?? 2048} token per parte (fino a ${MAX_CONTINUATIONS + 1} parti se la risposta e' lunga)`, ctx.signal)) throw new Error("Richiesta modello non autorizzata");
      ctx.signal.throwIfAborted(); hookToolContext.getStore()?.revalidatePermissionCall?.();
      if (providers().resolve(selected)?.provider !== resolved.provider) throw new Error("Provider cambiato durante la conferma");
      if (forkSource && !isDeepStrictEqual(ctx.modelContext, forkSource)) throw new Error("Contesto del fork cambiato durante la conferma");
      const provider = trackSessionUsage(resolved.provider, ctx.sessionDir ?? config().sessionDir, ctx.sessionId, () => {}, "auxiliary");
      type Turns = Parameters<typeof provider.complete>[0]["messages"];
      const ask = (history: Turns, first: boolean) => provider.complete({ system: forkSource ? forkSource.system : system.text, messages: history,
        ...(forkSource?.turnContext?{turnContext:forkSource.turnContext}:{}),
        ...(first && !input.fork && (prompt.blocks || system.blocks) ? { cacheBlocks: { system: system.blocks ?? [{ text: system.text }], prompt: prompt.blocks ?? [{ text: prompt.text }] } } : {}),
        ...(compiled?{forkPrefix:compiled,contextWindow:compiled.contextWindow,serviceTier:compiled.serviceTier}:{}),
        tools: compiled?.tools??[],...(forkSource?{toolChoice:'none' as const}:{}), model: resolved.modelId, maxTokens: Number(input.max_tokens ?? 2048), effort: String(input.effort ?? compiled?.effort??config().effort), signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(Number(input.timeout_ms ?? 60000))]), sessionId: compiled?.sessionId??ctx.sessionId });
      const apiError = JSON.stringify({ isAnswered: false, reason: "api-error", model: selected });
      const parts: string[] = []; let usage: Usage | undefined; let truncated = false;
      let history: Turns = [...context, { role: "user", content: [{ type: "text", text: prompt.text }] }];
      try {
        for (let round = 0; ; round++) {
          const turn = await ask(history, round === 0);
          if (turn.stopReason === "error" || turn.toolCalls.length) { if (!round) return apiError; truncated = true; break; }
          parts.push(turn.text); usage = addUsage(usage, turn.usage);
          if (turn.stopReason !== "max_tokens") break;
          if (round >= MAX_CONTINUATIONS || !turn.text.trim()) { truncated = true; break; }
          history = [...history, { role: "assistant", content: [{ type: "text", text: turn.text }] }, { role: "user", content: [{ type: "text", text: CONTINUE_PROMPT }] }];
        }
      } catch (error) { if (ctx.signal.aborted) throw error; if (!parts.length) return apiError; truncated = true; }
      const text = parts.join(""), body = input.paginate === false ? text : paginate(text, `risposta ${selected}`, ctx);
      return JSON.stringify({ isAnswered: true, text: body, model: selected, ...(usage ? { usage: { ...usage, input_tokens: usage.inputTokens, output_tokens: usage.outputTokens,
        cache_read_input_tokens: usage.cacheReadTokens, cache_creation_input_tokens: usage.cacheWriteTokens } } : {}), truncated,
        ...(parts.length > 1 ? { continuations: parts.length - 1 } : {}), ...(body !== text ? { paged: true, chars: text.length } : {}) });
    } }, true);
}
