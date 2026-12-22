import { formatLoopResult, runLearningFeedbackLoop } from "../gobidgroup/context-feedback-loop.js";
import type { ContextStoreSnapshot } from "../gobidgroup/context-snapshot.js";
import { TunerBaselineStore } from "../gobidgroup/tuner-baseline-store.js";
import { compileContext, type CompileInput, type CompiledContext } from "../gobidgroup/context-window-compiler.js";
import { formatMarketResult } from "../gobidgroup/token-market.js";
import type { ContextPackStats } from "./context-ledger.js";

export const MEMORY_RECALL_POINTER = "[MEMORIA]\nMemoria del progetto fuori contesto, si apre con recall: senza argomenti l'indice, "
  + "domains:[\"plan\"] attivita' aperte, files:[...] chi ha toccato un file, domains:[\"sessions\"] conversazioni passate. "
  + "Non dare per completate attivita' aperte senza verificarle.";

export interface LearningStore {
  readonly dir: string;
  readonly storeId: string;
  readonly scope: string;
}

export interface ContextPackInput {
  readonly compile: CompileInput & { readonly snapshot: ContextStoreSnapshot };
  readonly env: NodeJS.ProcessEnv;
  readonly sessionWasEmpty: boolean;
  readonly inheritedFrame: boolean;
  readonly learning: "off" | "tuned" | "online";
  readonly store: LearningStore;
}

export interface ContextPack {
  readonly block: string;
  readonly debug: string;
  readonly stats?: ContextPackStats;
}

const enabled = (value: string | undefined): boolean => /^(1|true|on|yes)$/i.test((value ?? "").trim());

export function contextPackInline(env: NodeJS.ProcessEnv): boolean {
  return enabled(env["TALOS_CONTEXT_PACK_INLINE"]);
}

function learnedStart({ dir, storeId, scope }: LearningStore): Partial<CompileInput> {
  try {
    const { weights, thresholds } = TunerBaselineStore.open(dir, storeId).startConfig(scope);
    return { weights, thresholds };
  } catch {
    return {};
  }
}

function compilePack({ compile, learning, store }: ContextPackInput): { readonly compiled: CompiledContext | null; readonly loop: string } {
  try {
    if (learning === "online") {
      const { loop, compiled } = runLearningFeedbackLoop(compile, store);
      return { compiled, loop: formatLoopResult(loop) };
    }
    return { compiled: compileContext(learning === "tuned" ? { ...compile, ...learnedStart(store) } : compile), loop: "" };
  } catch {
    try { return { compiled: compileContext(compile), loop: "" }; } catch { return { compiled: null, loop: "" }; }
  }
}

function packStats(compiled: CompiledContext): ContextPackStats {
  const selected = compiled.report.cleaned.length;
  return { tokens: compiled.tokensUsed, selected, dropped: Math.max(0, compiled.selected.length - selected),
    utility: compiled.metrics.contextUtility, staleRate: compiled.metrics.staleMemoryRate };
}

export function shouldIncludeContextPack(input: {
  readonly sessionWasEmpty: boolean;
  readonly inheritedFrame: boolean;
  readonly hasCompiledEvidence: boolean;
  readonly hasMemoryPacket: boolean;
}): boolean {
  return !input.sessionWasEmpty || input.inheritedFrame || input.hasCompiledEvidence || input.hasMemoryPacket;
}

export function buildContextPack(input: ContextPackInput): ContextPack {
  const { compile, env, sessionWasEmpty, inheritedFrame } = input;
  const inline = contextPackInline(env), explain = enabled(env["TALOS_CTX_LEARN_DEBUG"]);
  const { compiled, loop } = inline || explain ? compilePack(input) : { compiled: null, loop: "" };
  const debug = explain ? [loop, compiled?.market ? formatMarketResult(compiled.market) : ""].filter(Boolean).join("\n\n") : "";
  const packet = !compiled?.pack || sessionWasEmpty ? compile.snapshot.packet(12_000) : "";
  const included = shouldIncludeContextPack({ sessionWasEmpty, inheritedFrame,
    hasCompiledEvidence: Boolean(compiled?.report.cleaned.length), hasMemoryPacket: Boolean(packet) });
  if (!included) return { block: "", debug };
  if (!inline) return { block: MEMORY_RECALL_POINTER, debug };
  const block = compiled?.pack || packet;
  return { block, debug, ...(block && compiled ? { stats: packStats(compiled) } : {}) };
}
