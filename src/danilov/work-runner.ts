import {
  DEFAULT_LEASE_MS,
  WorkQueue,
  type QueueCounts,
  type WorkItem,
} from "./work-queue.js";

export interface ItemOutcome {
  readonly ok: boolean;
  readonly evidence?: readonly string[];
  readonly reason?: string;
}

export interface GateOutcome {
  readonly ok: boolean;
  readonly log: string;
}

export type LoopEvent =
  | { readonly type: "sweep"; readonly counts: QueueCounts }
  | { readonly type: "claimed"; readonly item: WorkItem }
  | { readonly type: "ran"; readonly item: WorkItem; readonly outcome: ItemOutcome; readonly ms: number }
  | { readonly type: "gate"; readonly item: WorkItem; readonly gate: GateOutcome }
  | { readonly type: "settled"; readonly item: WorkItem; readonly state: "done" | "retry" | "blocked" }
  | { readonly type: "idle"; readonly counts: QueueCounts }
  | { readonly type: "stopped"; readonly why: StopReason; readonly counts: QueueCounts };

export type StopReason = "coda-vuota" | "budget-item" | "scadenza" | "interrotto" | "errore-ripetuto";

export interface WorkLoopDeps {
  readonly queue: WorkQueue;
  readonly runItem: (item: WorkItem, signal: AbortSignal) => Promise<ItemOutcome>;
  readonly verify?: (item: WorkItem, outcome: ItemOutcome) => Promise<GateOutcome>;
  readonly owner?: string;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly onEvent?: (event: LoopEvent) => void;
}

export interface WorkLoopOptions {
  readonly maxItems?: number;
  readonly deadline?: number;
  readonly leaseMs?: number;
  readonly waitWhenEmptyMs?: number;
  readonly idleRounds?: number;
  readonly signal?: AbortSignal;
}

export interface LoopReport {
  readonly why: StopReason;
  readonly done: number;
  readonly retried: number;
  readonly blocked: number;
  readonly ms: number;
  readonly counts: QueueCounts;
}

export async function runWorkLoop(deps: WorkLoopDeps, options: WorkLoopOptions = {}): Promise<LoopReport> {
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const owner = deps.owner || "runner";
  const leaseMs = Math.max(1_000, options.leaseMs ?? DEFAULT_LEASE_MS);
  const maxItems = Math.max(1, Math.trunc(options.maxItems ?? 25));
  const idleRounds = Math.max(0, Math.trunc(options.idleRounds ?? 0));
  const startedAt = now();

  let done = 0;
  let retried = 0;
  let blocked = 0;
  let idle = 0;
  let crashes = 0;

  const emit = (event: LoopEvent): void => {
    try { deps.onEvent?.(event); } catch { }
  };
  const stop = (why: StopReason): LoopReport => {
    const counts = deps.queue.counts();
    emit({ type: "stopped", why, counts });
    return { why, done, retried, blocked, ms: now() - startedAt, counts };
  };

  while (done + retried + blocked < maxItems) {
    if (options.signal?.aborted) return stop("interrotto");
    if (options.deadline && now() >= options.deadline) return stop("scadenza");

    emit({ type: "sweep", counts: deps.queue.sweep(now()) });
    const item = deps.queue.claim(owner, leaseMs, now());
    if (!item) {
      const counts = deps.queue.counts();
      emit({ type: "idle", counts });
      if (idle >= idleRounds || !options.waitWhenEmptyMs) return stop("coda-vuota");
      idle += 1;
      await sleep(options.waitWhenEmptyMs);
      continue;
    }
    idle = 0;
    emit({ type: "claimed", item });

    const beat = setInterval(() => {
      try { deps.queue.heartbeat(item.id, owner, leaseMs, now()); } catch { }
    }, Math.max(1_000, Math.floor(leaseMs / 3)));
    if (typeof beat.unref === "function") beat.unref();

    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const at = now();
    let outcome: ItemOutcome;
    try {
      outcome = await deps.runItem(item, controller.signal);
      crashes = 0;
    } catch (error) {
      crashes += 1;
      outcome = { ok: false, reason: `esecuzione interrotta: ${(error as Error)?.message ?? String(error)}` };
    } finally {
      clearInterval(beat);
      options.signal?.removeEventListener("abort", onAbort);
    }
    emit({ type: "ran", item, outcome, ms: now() - at });

    let gate: GateOutcome | null = null;
    if (outcome.ok && deps.verify) {
      try {
        gate = await deps.verify(item, outcome);
      } catch (error) {
        gate = { ok: false, log: `verifica non eseguibile: ${(error as Error)?.message ?? String(error)}` };
      }
      emit({ type: "gate", item, gate });
    }

    const passed = outcome.ok && (gate ? gate.ok : true);
    if (passed) {
      const evidence = [...(outcome.evidence ?? []), ...(gate ? [`verifica: ${firstLines(gate.log, 2)}`] : [])];
      deps.queue.complete(item.id, evidence, now());
      done += 1;
      emit({ type: "settled", item, state: "done" });
    } else {
      const reason = gate && !gate.ok
        ? `verifica fallita: ${firstLines(gate.log, 6)}`
        : (outcome.reason || "esito negativo senza motivo dichiarato");
      deps.queue.fail(item.id, reason, now());
      const after = deps.queue.items().find((current) => current.id === item.id);
      if (after?.state === "blocked") {
        blocked += 1;
        emit({ type: "settled", item, state: "blocked" });
      } else {
        retried += 1;
        emit({ type: "settled", item, state: "retry" });
      }
    }

    if (crashes >= 2) return stop("errore-ripetuto");
  }

  return stop("budget-item");
}

function firstLines(text: string, lines: number): string {
  return String(text || "")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(0, lines)
    .join(" | ")
    .slice(0, 400);
}
