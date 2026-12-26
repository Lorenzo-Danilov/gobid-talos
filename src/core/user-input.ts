import type { ToolContext } from "./types.js";

type Ask = NonNullable<ToolContext["ask"]>;
export type UserAnswer = { readonly status: "answered"; readonly answer: string }
  | { readonly status: "unavailable" | "unanswered" | "skipped" | "chat" | "cancelled" | "failed" };

export const QUESTION_SKIPPED = "\u0000talos:question-skipped";
export const QUESTION_CHAT = "\u0000talos:question-chat";

export interface AskRequest { readonly outcomes?: boolean; readonly multiple?: boolean }

export const joinAnswers = (answers: readonly string[]): string => answers.join("; ");

export function severalAnswersPrompt(question: string, options: readonly string[], hint: string): string {
  return [question, ...options.map((option, index) => `${index + 1}. ${option}`), hint].join("\n");
}

export function plainAnswer(answer: string | null, request?: AskRequest): string | null {
  return !request?.outcomes && (answer === QUESTION_SKIPPED || answer === QUESTION_CHAT) ? null : answer;
}

const questionQueues = new WeakMap<Ask, Promise<void>>();

export async function requestAnswer(ask: Ask, question: string, options: readonly string[] | undefined, signal: AbortSignal, multiple = false): Promise<UserAnswer> {
  if (signal.aborted) return { status: "cancelled" };
  const previous = questionQueues.get(ask) ?? Promise.resolve();
  const pending = previous.then(async (): Promise<UserAnswer> => {
    if (signal.aborted) return { status: "cancelled" };
    try {
      const answer = await ask(question, options, signal, { outcomes: true, ...(multiple ? { multiple } : {}) });
      if (signal.aborted) return { status: "cancelled" };
      if (answer === QUESTION_SKIPPED) return { status: "skipped" };
      if (answer === QUESTION_CHAT) return { status: "chat" };
      return typeof answer === "string" && answer.trim()
        ? { status: "answered", answer }
        : { status: "unanswered" };
    } catch {
      return { status: "failed" };
    }
  });
  const settled = pending.then(() => {});
  questionQueues.set(ask, settled);
  void settled.then(() => { if (questionQueues.get(ask) === settled) questionQueues.delete(ask); });
  return new Promise<UserAnswer>((resolve) => {
    const abort = (): void => { signal.removeEventListener("abort", abort); resolve({ status: "cancelled" }); };
    signal.addEventListener("abort", abort, { once: true });
    void pending.then((answer) => { signal.removeEventListener("abort", abort); resolve(answer); });
    if (signal.aborted) abort();
  });
}

