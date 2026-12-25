export function streamWatchdog(outer: AbortSignal, idleMs: number, firstTokenMs = 600_000) {
  const controller = new AbortController();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let idle = false;
  let touchedAt = Date.now();
  let firstTokenExpired = false;
  let firstTimer: ReturnType<typeof setTimeout> | undefined;
  let rejectAbort: ((error: Error) => void) | undefined;
  const interrupted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  void interrupted.catch(() => {});
  const abort = (): void => {
    controller.abort();
    const error = new Error(firstTokenExpired ? "Provider first token timeout" : idle ? "Provider stream idle timeout" : "Richiesta interrotta");
    error.name = "AbortError";
    rejectAbort?.(error);
  };
  const touch = (): void => {
    touchedAt = Date.now();
    clearTimeout(idleTimer);
    if (idleMs > 0 && !controller.signal.aborted) idleTimer = setTimeout(() => { idle = true; abort(); }, idleMs);
  };
  if (outer.aborted) abort();
  else outer.addEventListener("abort", abort, { once: true });
  touch();
  if (firstTokenMs > 0 && !controller.signal.aborted)
    firstTimer = setTimeout(() => { firstTokenExpired = true; abort(); }, firstTokenMs);
  return {
    signal: controller.signal,
    touch,
    output(): void { clearTimeout(firstTimer); touch(); },
    firstTokenTimedOut: () => firstTokenExpired,
    stalled: () => idle,
    touchedAt: () => touchedAt,
    drop(): void { if (!controller.signal.aborted) abort(); },
    run<T>(start: () => Promise<T>): Promise<T> {
      if (controller.signal.aborted) return interrupted;
      return Promise.race([interrupted, Promise.resolve().then(start)]);
    },
    cleanup(): void { clearTimeout(idleTimer); clearTimeout(firstTimer); outer.removeEventListener("abort", abort); },
  };
}
