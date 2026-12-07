import type { CompletionRequest, ModelTurn, Provider } from "./types.js";
import type { UserInbox } from "./user-inbox.js";

export async function completeWithSteering(provider: Provider, request: CompletionRequest,
  inbox?: UserInbox): Promise<ModelTurn | null> {
  if (!inbox?.onImmediate) return provider.complete(request);
  const controller = new AbortController();
  let active = true;
  let interrupt!: (result: ModelTurn | null) => void;
  const interrupted = new Promise<ModelTurn | null>(resolve => { interrupt = resolve; });
  const stop = (): void => {
    interrupt({ text: "interrotto", toolCalls: [], stopReason: "error" });
    controller.abort();
  };
  request.signal.addEventListener("abort", stop, { once: true });
  const unsubscribe = inbox.onImmediate(() => {
    interrupt(null);
    controller.abort();
  });
  if (request.signal.aborted) stop();
  try {
    if (controller.signal.aborted) return await interrupted;
    return await Promise.race([interrupted, provider.complete({
      ...request,
      signal: controller.signal,
      onTransport: event => { if (active && !controller.signal.aborted) request.onTransport?.(event); },
      onToolReady: call => { if (active && !controller.signal.aborted) request.onToolReady?.(call); },
      onDelta: delta => { if (active && !controller.signal.aborted) request.onDelta?.(delta); },
      onToolDelta: delta => { if (active && !controller.signal.aborted) request.onToolDelta?.(delta); },
      onReasoning: delta => { if (active && !controller.signal.aborted) request.onReasoning?.(delta); },
      onActivity: label => { if (active && !controller.signal.aborted) request.onActivity?.(label); },
    })]);
  } finally {
    active = false;
    unsubscribe();
    request.signal.removeEventListener("abort", stop);
  }
}
