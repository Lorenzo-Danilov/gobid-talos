import type { ToolContext } from "./types.js";

const queues = new WeakMap<ToolContext["confirm"], Promise<void>>();

export async function queuedConfirmation(confirm: ToolContext["confirm"], action: string, detail: string,
  signal: AbortSignal, origin?: import("./types.js").ConfirmOrigin): Promise<boolean> {
  if (signal.aborted) return false;
  const previous = queues.get(confirm) ?? Promise.resolve();
  const pending = previous.then(() => signal.aborted ? false : confirm(action, detail, signal, origin));
  const settled = pending.then(() => {}, () => {});
  queues.set(confirm, settled);
  void settled.then(() => { if (queues.get(confirm) === settled) queues.delete(confirm); });
  return new Promise<boolean>((resolve, reject) => {
    const abort = (): void => { signal.removeEventListener("abort", abort); resolve(false); };
    signal.addEventListener("abort", abort, { once: true });
    void pending.then(value => { signal.removeEventListener("abort", abort); resolve(value); },
      error => { signal.removeEventListener("abort", abort); reject(error); });
    if (signal.aborted) abort();
  });
}
