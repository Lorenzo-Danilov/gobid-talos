import type { SamplingModel } from "../mcp/sampling.js";
import { trackSessionUsage } from "./session-usage.js";
import type { Provider } from "./types.js";

export interface SamplingSource {
  readonly model: () => string;
  readonly resolve: (model: string) => { readonly provider: Provider; readonly modelId: string } | null | undefined;
  readonly session: () => { readonly id: string; readonly dir: string };
}

export function sessionSamplingModel(source: SamplingSource): SamplingModel {
  return {
    name: source.model,
    complete: async (request, scope, signal) => {
      const resolved = source.resolve(source.model()), session = source.session();
      if (!resolved) throw new Error("Modello non disponibile");
      const provider = trackSessionUsage(resolved.provider, scope.sessionDir ?? session.dir, scope.sessionId ?? session.id, () => {}, "auxiliary");
      const turn = await provider.complete({ model: resolved.modelId, usagePurpose: "auxiliary", system: request.system, maxTokens: request.maxTokens, tools: [], signal,
        messages: request.messages.map(({ role, texts }) => ({ role, content: texts.map(text => ({ type: "text" as const, text })) })) });
      if (turn.stopReason === "error" || turn.refusal) throw new Error("Risposta del modello non disponibile");
      return { text: turn.text, model: resolved.modelId, truncated: turn.stopReason === "max_tokens" };
    },
  };
}
