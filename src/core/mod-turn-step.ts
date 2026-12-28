import type { MiddlewareRegistry } from "../extensions/middleware.js";
import { ccToolName, CC_TOOL_NAMES } from "./mod-tool-names.js";
import { pushTurnStepChunk, withTurnStepOutlet, type TurnStepChunk } from "./mod-turn-step-stream.js";
import type { CompletionRequest, ModelTurn, ToolCallPart } from "./types.js";

type Data = Record<string, unknown>;
export type TurnStepCall = (request: CompletionRequest) => Promise<ModelTurn | null>;
const STOPS: Readonly<Record<ModelTurn["stopReason"], string | null>> = { end: "end_turn", tool_use: "tool_use", max_tokens: "max_tokens", error: null };
const TOOL_NAMES = new Map(Object.entries(CC_TOOL_NAMES).map(([own, shown]) => [shown, own]));

function parsed(json: string): Pick<ToolCallPart, "input" | "inputTruncatedChars" | "inputMalformed"> {
  try {
    const input: unknown = JSON.parse(json || "{}");
    if (input && typeof input === "object" && !Array.isArray(input)) return { input: input as Data };
  } catch { }
  return { input: {}, inputTruncatedChars: json.length, inputMalformed: true };
}

class ShownResponse {
  text = "";
  private readonly tools = new Map<number, { readonly id: string; readonly name: string; json: string }>();
  constructor(private readonly request: CompletionRequest) {}

  receive(chunk: TurnStepChunk): void {
    if (chunk.kind === "text") { this.text += chunk.text; this.request.onDelta?.(chunk.text); }
    else if (chunk.kind === "thinking") this.request.onReasoning?.(chunk.text);
    else if (chunk.kind === "tool") this.tools.set(chunk.index, { id: chunk.id, name: chunk.name, json: "" });
    else if (chunk.kind === "input") { const tool = this.tools.get(chunk.index); if (tool) tool.json += chunk.json; }
  }

  calls(original: readonly ToolCallPart[]): readonly ToolCallPart[] {
    return [...this.tools.values()].map(tool => {
      const same = original.find(call => call.id === tool.id && ccToolName(call.name) === tool.name);
      return same && JSON.stringify(same.input) === tool.json ? same : { type: "tool_call", id: tool.id, name: same?.name ?? TOOL_NAMES.get(tool.name) ?? tool.name, ...parsed(tool.json) };
    });
  }
}

export async function runStreamedTurnStep(registry: MiddlewareRegistry, step: { readonly turnId: string; readonly index: number }, request: CompletionRequest, signal: AbortSignal, call: TurnStepCall): Promise<{ readonly result: unknown; readonly turn: ModelTurn | null | undefined }> {
  const shown = new ShownResponse(request);
  let turn: ModelTurn | null | undefined, sent = "";
  const { onToolReady: _ready, onToolDelta: _delta, ...rest } = request;
  const result = await withTurnStepOutlet(chunk => shown.receive(chunk), () => registry.dispatch("turn.step", { ...step }, async final => {
    if (final["turnId"] !== step.turnId || final["index"] !== step.index) throw new Error("turn.step: identita' del passo immutabile");
    let index = 0, kind: "text" | "thinking" | undefined;
    sent = "";
    const piece = (next: "text" | "thinking", text: string): void => {
      if (kind && kind !== next) index += 1;
      kind = next;
      if (next === "text") sent += text;
      pushTurnStepChunk({ kind: next, index, text });
    };
    turn = await call({ ...rest, onDelta: text => piece("text", text), onReasoning: text => piece("thinking", text) });
    const failed = !turn || turn.stopReason === "error", calls = turn && !failed ? turn.toolCalls : [], stopReason = turn ? STOPS[turn.stopReason] : null;
    if (turn && !failed && !sent && turn.text) piece("text", turn.text);
    for (const [position, part] of calls.entries()) {
      const at = index + 1 + position;
      pushTurnStepChunk({ kind: "tool", index: at, id: part.id, name: ccToolName(part.name) });
      pushTurnStepChunk({ kind: "input", index: at, json: JSON.stringify(part.input) });
    }
    pushTurnStepChunk({ kind: "stop", stopReason, usage: turn?.usage ?? null });
    return { ...step, answer: turn?.text ?? "", stopReason, usage: turn?.usage ?? null, toolUses: calls.map(part => ({ id: part.id, name: ccToolName(part.name), input: part.input })) };
  }, { signal }));
  if (turn === null || turn && (turn.stopReason === "error" || turn.refusal)) return { result, turn };
  const calls = shown.calls(turn?.toolCalls ?? []);
  if (!turn) {
    const answer = (result as Data | undefined)?.["answer"];
    const text = shown.text || (typeof answer === "string" ? answer : "");
    return { result, turn: text || calls.length ? { text, toolCalls: calls, stopReason: calls.length ? "tool_use" : "end" } : undefined };
  }
  if (shown.text === sent && calls.length === turn.toolCalls.length && calls.every((part, index) => part === turn!.toolCalls[index])) return { result, turn };
  const { nativeContent: _native, ...kept } = turn;
  return { result, turn: { ...kept, text: shown.text === sent ? turn.text : shown.text, toolCalls: calls, stopReason: calls.length ? "tool_use" : turn.stopReason === "tool_use" ? "end" : turn.stopReason } };
}
