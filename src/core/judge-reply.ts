import type { ModelTurn } from "./types.js";

export type JudgeReply =
  | { readonly value: Readonly<Record<string, unknown>>; readonly failure?: undefined }
  | { readonly value?: undefined; readonly failure: string };

function interrupted(turn: ModelTurn): string | undefined {
  if (turn.refusal) return "il provider ha rifiutato la richiesta";
  if (turn.stopReason === "error") return `errore del provider: ${turn.text.replace(/\s+/g, " ").trim().slice(0, 160) || "senza dettagli"}`;
  if (turn.stopReason === "max_tokens") return "risposta del modello troncata";
  if (turn.stopReason !== "end" || turn.toolCalls.length) return "risposta del modello incompleta";
  return undefined;
}

export function parseJudgeText(text: string, options: { readonly embedded?: boolean } = {}): JudgeReply {
  const body = options.embedded ? /\{[\s\S]*\}/.exec(text)?.[0] : text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  if (!body) return { failure: "risposta del modello non strutturata" };
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value)
      ? { value: value as Record<string, unknown> }
      : { failure: "risposta del modello non strutturata" };
  } catch {
    return { failure: "JSON del modello non valido" };
  }
}

export function readJudgeReply(turn: ModelTurn, options: { readonly embedded?: boolean } = {}): JudgeReply {
  const failure = interrupted(turn);
  return failure ? { failure } : parseJudgeText(turn.text, options);
}

export function judgeObject(turn: ModelTurn): Readonly<Record<string, unknown>> {
  const reply = readJudgeReply(turn);
  if (!reply.value) throw new Error(reply.failure);
  return reply.value;
}
