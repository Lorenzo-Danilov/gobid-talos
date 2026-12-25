import type { ModelTurn } from "../core/types.js";

export function prematureTurn(sender: { readonly subject: string; readonly name: string }, streamedText: string, readError?: unknown, usage?: ModelTurn["usage"]): ModelTurn {
  const detail = readError instanceof Error && readError.message ? ` (${readError.message})` : "";
  const text = streamedText
    ? `Risposta ${sender.name} incompleta: EOF prematuro dopo ${streamedText.length} caratteri; nessuna tool call e' stata eseguita.`
    : `Errore di rete: connection closed prima che ${sender.subject} completasse la risposta${detail}.`;
  return { text, toolCalls: [], stopReason: "error", usage };
}
