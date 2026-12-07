import type { ToolContext } from "./types.js";

type Ask = NonNullable<ToolContext["ask"]>;
export type UserAnswer = { readonly status: "answered"; readonly answer: string }
  | { readonly status: "unavailable" | "unanswered" | "cancelled" | "failed" };

const questionQueues = new WeakMap<Ask, Promise<void>>();

export async function requestAnswer(ask: Ask, question: string, options: readonly string[] | undefined, signal: AbortSignal): Promise<UserAnswer> {
  if (signal.aborted) return { status: "cancelled" };
  const previous = questionQueues.get(ask) ?? Promise.resolve();
  const pending = previous.then(async (): Promise<UserAnswer> => {
    if (signal.aborted) return { status: "cancelled" };
    try {
      const answer = await ask(question, options, signal);
      if (signal.aborted) return { status: "cancelled" };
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

