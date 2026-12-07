import type { Message } from "./types.js";


const LARGE_RESULT_CHARS = 20_000;
const LOW_CACHE_SHARE = 0.5;
const MIN_PROMPT_TOKENS_FOR_CACHE_WARNING = 200_000;

export interface UsageWarningInput {
  readonly effort?: string;
  readonly history: readonly Message[];
  readonly promptTokens: number;
  readonly cacheReadTokens: number;
}

export function usageWarnings(input: UsageWarningInput): string[] {
  const warnings: string[] = [];
  if (input.effort === "max" || input.effort === "xhigh") {
    warnings.push(`Effort ${input.effort}: ogni risposta ragiona a lungo e consuma molti token in output. Per il lavoro di routine prova /effort high o medium.`);
  }
  let large = 0, largeChars = 0;
  for (const message of input.history) {
    for (const part of message.content) {
      if (part.type !== "tool_result") continue;
      const size = String(part.output ?? "").length;
      if (size >= LARGE_RESULT_CHARS) { large++; largeChars += size; }
    }
  }
  if (large) {
    warnings.push(`${large} risultat${large === 1 ? "o" : "i"} di strumenti molto grand${large === 1 ? "e" : "i"} in conversazione (circa ${Math.round(largeChars / 4000)}k token, rimandati a ogni richiesta). Limita l'output dei comandi (head, rg con percorsi mirati) o compatta con /compact.`);
  }
  if (input.promptTokens >= MIN_PROMPT_TOKENS_FOR_CACHE_WARNING && input.cacheReadTokens / input.promptTokens < LOW_CACHE_SHARE) {
    warnings.push(`Solo il ${Math.round(input.cacheReadTokens / input.promptTokens * 100)}% dell'input è servito dalla cache: cambi di modello o effort, compattazioni e pause lunghe la fanno ricostruire.`);
  }
  return warnings;
}
