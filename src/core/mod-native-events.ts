import type { MiddlewareRegistry } from "../extensions/middleware.js";
import type { CompletionRequest, ModelTurn, ToolCallPart, ToolDef } from "./types.js";
import { ccToolName } from "./mod-tool-names.js";
import { streamsTurnStep } from "./mod-turn-step-stream.js";
import { runStreamedTurnStep, type TurnStepCall } from "./mod-turn-step.js";
import { validateToolCheck, type ToolCheckResult } from "./tool-check.js";

type Data = Record<string, unknown>;

const denied = (value: unknown): string | undefined => value && typeof value === "object" && typeof (value as Data).deny === "string" ? String((value as Data).deny) : undefined;

export function observeModEvent(registry: MiddlewareRegistry | undefined, event: string, input: Data, signal: AbortSignal): void {
  if (!registry?.has(event) || signal.aborted) return;
  void registry.dispatch(event, input, async () => undefined, { signal }).catch(() => {});
}

export async function runTurnStep(registry: MiddlewareRegistry | undefined, step: { turnId: string; index: number; model: string; messageCount: number; agentId?: string },
  signal: AbortSignal, call: TurnStepCall, request: CompletionRequest): Promise<ModelTurn | null> {
  if (!registry?.has("turn.step")) return call(request);
  let turn: ModelTurn | null | undefined, result: unknown;
  if (streamsTurnStep(registry)) ({ turn, result } = await runStreamedTurnStep(registry, step, request, signal, call));
  else result = await registry.dispatch("turn.step", { ...step }, async final => {
    if (final.turnId !== step.turnId || final.index !== step.index) throw new Error("turn.step: identita' del passo immutabile");
    turn = await call(request);
    if (!turn) return { turnId: step.turnId, index: step.index, answer: "", stopReason: "interrupted", usage: null, toolUses: [] };
    return { turnId: step.turnId, index: step.index, answer: turn.text, stopReason: turn.stopReason, usage: turn.usage ?? null,
      toolUses: turn.toolCalls.map(part => ({ id: part.id, name: ccToolName(part.name), input: part.input })) };
  }, { signal });
  const refusal = denied(result);
  if (refusal) throw new Error("Passo del modello negato da una mod: " + refusal);
  if (turn === undefined) throw new Error("turn.step: una mod ha risposto senza far rispondere il modello");
  return turn;
}

export async function judgeWithMods<T extends { decision: string; reason?: string }>(registry: MiddlewareRegistry | undefined, call: ToolCallPart | undefined,
  signal: AbortSignal, classify: () => Promise<T>): Promise<T | ToolCheckResult> {
  if (!registry?.has("tool.judge") || !call) return classify();
  let classified: T | undefined;
  try {
    const result = await registry.dispatch("tool.judge", { tool: ccToolName(call.name), input: structuredClone(call.input), tool_use_id: call.id }, async () => {
      classified = await classify();
      return { decision: classified.decision, ...(classified.reason ? { reason: classified.reason } : {}) };
    }, { signal, validateResult: validateToolCheck });
    validateToolCheck(result);
    return classified && result.decision === classified.decision ? classified : result;
  } catch (error) {
    signal.throwIfAborted();
    if (classified) throw error;
    return classify();
  }
}

export async function reportAgent<R extends { slug: string; ok: boolean; summary: string; error?: string }>(registry: MiddlewareRegistry | undefined, report: R,
  meta: { subagentType?: string; parent?: string; stopped: boolean }, signal: AbortSignal): Promise<R> {
  if (!registry?.has("agent.report")) return report;
  const text = report.ok ? report.summary : report.error ?? report.summary;
  const input = { agentId: report.slug, ...(meta.parent ? { parentAgentId: meta.parent } : {}), subagentType: meta.subagentType ?? "general-purpose",
    provider: { plugin: "engine", tier: "core" }, status: meta.stopped ? "stopped" : report.ok ? "completed" : "failed", text };
  try {
    const result = await registry.dispatch("agent.report", input, async final => ({ text: typeof final.text === "string" ? final.text : text }), { signal }) as Data | undefined;
    if (!result || typeof result !== "object") return report;
    const replaced = typeof result.consumed === "string" ? "[report consumed: " + result.consumed + "]" : typeof result.text === "string" ? result.text : text;
    const warned = typeof result.warning === "string" ? replaced + "\n[warning] " + result.warning : replaced;
    if (warned === text) return report;
    return report.ok ? { ...report, summary: warned } : { ...report, error: warned };
  } catch { return report; }
}

export function modMentionGate(registry: MiddlewareRegistry | undefined, signal: AbortSignal, agentId?: string) {
  return async (candidate: { mention: { raw: string; start?: number; end?: number }; file: string }): Promise<boolean> => {
    if (!registry?.has("prompt.mention")) return true;
    const { mention, file } = candidate;
    const input = { mention: mention.raw, path: file, ...(mention.start ? { offset: mention.start, limit: (mention.end ?? mention.start) - mention.start + 1 } : {}),
      ...(agentId ? { agentId } : {}) };
    try {
      const result = await registry.dispatch("prompt.mention", input, async () => ({ type: "file" }), { signal }) as Data | undefined;
      return !(result && typeof result === "object" && (result.type === null || denied(result)));
    } catch { signal.throwIfAborted(); return true; }
  };
}

export async function gateCompaction(registry: MiddlewareRegistry | undefined, input: { trigger: "manual" | "auto" | "plugin"; instructions?: string; agentId?: string;
  messages: readonly { role: string; content: readonly { type: string; text?: string }[] }[] }, signal: AbortSignal): Promise<{ skip?: string; instructions?: string }> {
  if (!registry?.has("session.compact")) return input.instructions ? { instructions: input.instructions } : {};
  const messages = input.messages.filter(message => message.role !== "system").slice(-4096)
    .map(message => ({ role: message.role === "assistant" ? "assistant" : "user", text: message.content.flatMap(part => part.type === "text" && part.text ? [part.text] : []).join("\n") }));
  let instructions = input.instructions;
  const result = await registry.dispatch("session.compact", { trigger: input.trigger, ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.instructions ? { instructions: input.instructions } : {}), messages }, async final => {
    if (final.trigger !== input.trigger) throw new Error("session.compact: trigger immutabile");
    instructions = typeof final.instructions === "string" && final.instructions ? final.instructions.slice(0, 16000) : undefined;
    return { messages };
  }, { signal }) as Data | undefined;
  const skip = result && typeof result === "object" ? result.skip ?? denied(result) : undefined;
  if (typeof skip === "string") return { skip };
  return instructions ? { instructions } : {};
}

export async function gateConversationLoad(registry: MiddlewareRegistry | undefined, input: { id?: string }, signal: AbortSignal): Promise<string | undefined> {
  if (!registry?.has("session.load")) return undefined;
  const result = await registry.dispatch("session.load", { ...input }, async final => {
    if (final.id !== input.id) throw new Error("session.load: evento immutabile");
    return { id: input.id ?? "new" };
  }, { signal }) as Data | undefined;
  const skip = result && typeof result === "object" ? result.skip ?? denied(result) : undefined;
  return typeof skip === "string" ? skip : undefined;
}

export async function gateSessionSend(registry: MiddlewareRegistry | undefined, input: { to: string; text: string; agentId?: string }, signal: AbortSignal): Promise<{ text: string } | { refused: string }> {
  if (!registry?.has("session.send")) return { text: input.text };
  let sent = input.text;
  const result = await registry.dispatch("session.send", { ...input, origin: { kind: "model" } }, async final => {
    if (final.to !== input.to) throw new Error("session.send: destinatario immutabile");
    if (typeof final.text !== "string" || !final.text) throw new Error("session.send: testo non valido");
    sent = final.text.slice(0, 100000);
    return { isDelivered: true };
  }, { signal }) as Data | undefined;
  const refusal = denied(result) ?? (result && typeof result === "object" && result.isDelivered === false ? String(result.reason ?? "rifiutato") : undefined);
  return refusal !== undefined ? { refused: refusal } : { text: sent };
}

export async function receiveWithMods(registry: MiddlewareRegistry | undefined, input: { origin: { kind: string }; text: string; agentId?: string }, signal: AbortSignal): Promise<string | null> {
  if (!registry?.has("session.receive")) return input.text;
  try {
    const result = await registry.dispatch("session.receive", { ...input }, async final => ({ text: typeof final.text === "string" ? final.text : input.text }), { signal }) as Data | undefined;
    if (result && typeof result === "object" && typeof result.consumed === "string") return null;
    return result && typeof result === "object" && typeof result.text === "string" ? result.text.slice(0, 200000) : input.text;
  } catch { signal.throwIfAborted(); return input.text; }
}

export async function offerTools(registry: MiddlewareRegistry | undefined, tools: readonly ToolDef[], owner: (name: string) => string | undefined,
  signal: AbortSignal, agentId?: string): Promise<ToolDef[]> {
  if (!registry?.has("tool.offer")) return [...tools];
  const offered = await Promise.all(tools.map(async tool => {
    const plugin = owner(tool.name);
    const input = { tool: ccToolName(tool.name), provider: { plugin: plugin ?? "engine", tier: plugin ? "user" : "core" }, for: "list", ...(agentId ? { agentId } : {}) };
    try {
      const result = await registry.dispatch("tool.offer", input, async () => ({ isOffered: true }), { signal });
      return !(result && typeof result === "object" && (result as Data).isOffered === false) && !denied(result);
    } catch { signal.throwIfAborted(); return true; }
  }));
  return tools.filter((_tool, index) => offered[index]);
}

export async function runToolWithMods<T>(registry: MiddlewareRegistry | undefined, call: { id: string; name: string; input: Data }, signal: AbortSignal,
  run: () => Promise<T>, fromResult: (value: unknown) => T): Promise<T> {
  if (!registry?.has("tool.run")) return run();
  let ran = false, output: T | undefined;
  const input = { tool: ccToolName(call.name), input: structuredClone(call.input), tool_use_id: call.id };
  const result = await registry.dispatch("tool.run", input, async final => {
    if (final.tool !== input.tool || final.tool_use_id !== call.id) throw new Error("tool.run: identita' della chiamata immutabile");
    output = await run(); ran = true;
    return { result: output };
  }, { signal });
  const refusal = denied(result);
  if (refusal) throw new Error("Esecuzione negata da una mod: " + refusal);
  if (ran && result && typeof result === "object" && (result as Data).result === output) return output as T;
  if (result && typeof result === "object" && "result" in (result as Data)) return fromResult((result as Data).result);
  if (ran) return output as T;
  throw new Error("tool.run: una mod non ha eseguito lo strumento ne' fornito un result");
}
