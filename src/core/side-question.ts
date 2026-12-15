import type { Message, Provider } from "./types.js";


const MAX_CONTEXT_CHARS = 24_000;
const SYSTEM = "Rispondi in breve a una domanda a lato sulla conversazione in corso. "
  + "Non puoi usare strumenti ne' modificare nulla: se la risposta richiede di agire, dillo in una riga. "
  + "Rispondi nella lingua della domanda.";

function transcriptText(message: Message): string {
  return message.content.map((part) => {
    if (part.type === "text") return part.text;
    if (part.type === "tool_call") return `[strumento ${part.name}]`;
    if (part.type === "tool_result") return `[risultato: ${String(part.output ?? "").slice(0, 400)}]`;
    return "";
  }).filter(Boolean).join("\n");
}

export function sideQuestionContext(history: readonly Message[], maxChars = MAX_CONTEXT_CHARS): string {
  const rows: string[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0 && used < maxChars; i--) {
    const row = `[${history[i]!.role}] ${transcriptText(history[i]!)}`.trim();
    if (!row) continue;
    const piece = row.length > maxChars - used ? row.slice(row.length - (maxChars - used)) : row;
    rows.unshift(piece);
    used += piece.length;
  }
  return rows.join("\n\n");
}

export async function askSideQuestion(provider: Provider, options: {
  readonly model: string; readonly question: string; readonly history: readonly Message[];
  readonly signal: AbortSignal; readonly sessionId?: string;
}): Promise<string> {
  const context = sideQuestionContext(options.history);
  const result = await provider.complete({
    usagePurpose: "auxiliary", model: options.model, system: SYSTEM, tools: [], maxTokens: 2048,
    messages: [{ role: "user", content: [{ type: "text", text:
      (context ? `Conversazione in corso (estratto):\n\n${context}\n\n` : "") + `Domanda a lato: ${options.question}` }] }],
    signal: options.signal, ...(options.sessionId ? { sessionId: `btw-${options.sessionId}` } : {}),
  });
  if (result.stopReason === "error") throw new Error(result.text || "Il provider non ha risposto.");
  return result.text.trim() || "(nessuna risposta)";
}
