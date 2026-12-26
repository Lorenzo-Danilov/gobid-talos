import { severalAnswersPrompt, type AskRequest } from "../core/user-input.js";
import { COMPUTER_USE_CONSENT } from "../tools/capabilities.js";

export type RpcComputerUse = "ask" | "always";

export type RpcAsk = (question: string, options?: readonly string[], signal?: AbortSignal, request?: AskRequest) => Promise<string | null>;

export interface RpcAskHost {
  readonly computerUse: () => RpcComputerUse;
  readonly confirm: (action: string, detail: string, signal?: AbortSignal) => Promise<boolean>;
  readonly select: (question: string, options: readonly string[]) => Promise<string | null>;
  readonly input: (question: string) => Promise<string | null>;
}

export function parseComputerUse(value: unknown): RpcComputerUse | null {
  return value === "ask" || value === "always" ? value : null;
}

export function createRpcAsk(host: RpcAskHost): RpcAsk {
  return async (question, options, signal, request) => {
    if (signal?.aborted) return null;
    if (options?.includes(COMPUTER_USE_CONSENT)) {
      const refusal = options.find((option) => option !== COMPUTER_USE_CONSENT) ?? null;
      if (host.computerUse() === "always") return COMPUTER_USE_CONSENT;
      const allowed = await host.confirm("computer_use", question, signal);
      return allowed && !signal?.aborted ? COMPUTER_USE_CONSENT : refusal;
    }
    const answer = options?.length && request?.multiple ? await host.input(severalAnswersPrompt(question, options, "Puoi indicarne più di una."))
      : options?.length ? await host.select(question, options) : await host.input(question);
    return signal?.aborted ? null : answer;
  };
}
