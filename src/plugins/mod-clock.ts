import { hookToolContext } from "../hooks/tool-context.js";
interface SleepOptions { signal?: AbortSignal }
export function createModClock(lifetime: AbortSignal, onError: (error: unknown) => void) {
  const pending = new Set<() => void>();
  const delay = (ms: number, repeating = false) => {
    if (!Number.isInteger(ms) || ms < (repeating ? 1 : 0) || ms > 2147483647) throw new Error("Intervallo clock mod non valido");
    lifetime.throwIfAborted();
    if (pending.size >= 128) throw new Error("Clock mod: massimo 128 attese contemporanee");
  };
  lifetime.addEventListener("abort", () => { for (const cancel of [...pending]) cancel(); }, { once: true });
  const timer = (ms: number, fn: () => unknown, repeating: boolean) => {
    delay(ms, repeating); if (typeof fn !== "function") throw new Error("Callback clock mod non valida");
    let stopped = false, handle: ReturnType<typeof setTimeout>;
    const cancel = () => { stopped = true; clearTimeout(handle); pending.delete(cancel); };
    const tick = async () => {
      if (stopped || lifetime.aborted) return;
      try {
        const queue = hookToolContext.getStore()?.commandClient?.queue;
        if (queue) await queue.detached(async () => fn()); else await fn();
      } catch (error) { cancel(); onError(error); return; }
      if (stopped || lifetime.aborted) return;
      if (repeating) handle = setTimeout(() => void tick(), ms); else cancel();
    };
    pending.add(cancel); handle = setTimeout(() => void tick(), ms);
    return { cancel };
  };
  return {
    now: () => Date.now(),
    sleep(ms: number, options: SleepOptions = {}): Promise<void> {
      try { delay(ms); } catch (error) { return Promise.reject(error); }
      const signal = options.signal ? AbortSignal.any([lifetime, options.signal]) : lifetime;
      if (signal.aborted) return Promise.reject(signal.reason);
      return new Promise((done, reject) => {
        const cleanup = () => { clearTimeout(handle); signal.removeEventListener("abort", cancel); pending.delete(cancel); };
        const cancel = () => { cleanup(); reject(signal.reason ?? new Error("Clock mod interrotto")); };
        const handle = setTimeout(() => { cleanup(); done(); }, ms);
        pending.add(cancel); signal.addEventListener("abort", cancel, { once: true });
      });
    },
    after: (ms: number, fn: () => unknown) => timer(ms, fn, false),
    every: (ms: number, fn: () => unknown) => timer(ms, fn, true),
  };
}
