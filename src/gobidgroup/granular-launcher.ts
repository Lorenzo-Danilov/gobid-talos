import type { AgentEvent, SpawnAgentSpec } from "../core/types.js";


export type TaskUnitStatus = "pending" | "running" | "done" | "failed" | "skipped";

export interface TaskUnit {
  readonly id: string;
  readonly goal: string;
  readonly deps?: readonly string[];
  readonly weight?: number;
  readonly assignment?: SpawnAgentSpec;
}

export interface TaskUnitResult {
  readonly id: string;
  readonly status: TaskUnitStatus;
  readonly summary: string;
  readonly error?: string;
  readonly blockedBy?: readonly string[];
  readonly startedAt?: number;
  readonly endedAt?: number;
}

export interface TaskRunResult {
  readonly summary: string;
}
export type TaskRunner = (
  unit: TaskUnit,
  ctx: { readonly signal: AbortSignal; readonly emit: (event: AgentEvent) => void; readonly prerequisites?: readonly TaskUnitResult[] },
) => Promise<TaskRunResult>;

export interface GranularLaunchSpec {
  readonly units: readonly TaskUnit[];
  readonly runner: TaskRunner;
  readonly signal: AbortSignal;
  readonly concurrency?: number;
  readonly onEvent?: (id: string, event: AgentEvent) => void;
  readonly onNotice?: (text: string) => void;
  readonly compatible?: (left: TaskUnit, right: TaskUnit) => boolean;
}

export interface GranularLaunchReport {
  readonly results: readonly TaskUnitResult[];
  readonly ok: boolean;
  readonly done: number;
  readonly failed: number;
  readonly skipped: number;
}

export class GraphError extends Error {}

export function topoOrder(units: readonly TaskUnit[]): string[] {
  const ids = new Set<string>();
  for (const u of units) {
    if (ids.has(u.id)) throw new GraphError(`id duplicato: ${u.id}`);
    ids.add(u.id);
  }
  for (const u of units) {
    for (const d of u.deps ?? []) {
      if (!ids.has(d)) throw new GraphError(`dipendenza inesistente: ${u.id} -> ${d}`);
      if (d === u.id) throw new GraphError(`auto-dipendenza: ${u.id}`);
    }
  }
  const indeg = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const u of units) indeg.set(u.id, (u.deps ?? []).length);
  for (const u of units) {
    for (const d of u.deps ?? []) {
      const arr = dependents.get(d) ?? [];
      arr.push(u.id);
      dependents.set(d, arr);
    }
  }
  const ready = units.filter((u) => (indeg.get(u.id) ?? 0) === 0).map((u) => u.id);
  ready.sort();
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const dep of dependents.get(id) ?? []) {
      const n = (indeg.get(dep) ?? 0) - 1;
      indeg.set(dep, n);
      if (n === 0) {
        ready.push(dep);
        ready.sort();
      }
    }
  }
  if (order.length !== units.length) {
    const cyc = units.map((u) => u.id).filter((id) => !order.includes(id));
    throw new GraphError(`ciclo nel grafo delle dipendenze: ${cyc.join(", ")}`);
  }
  return order;
}

export function granularConcurrency(env: NodeJS.ProcessEnv, fallback = 4): number {
  const n = Number(env["TALOS_GRANULAR_CONCURRENCY"]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export async function launchGranular(spec: GranularLaunchSpec): Promise<GranularLaunchReport> {
  const { units, runner, signal, onEvent, onNotice } = spec;
  topoOrder(units);

  const limit = Math.max(1, spec.concurrency ?? granularConcurrency(process.env));
  const byId = new Map(units.map((u) => [u.id, u]));
  const status = new Map<string, TaskUnitStatus>();
  const result = new Map<string, TaskUnitResult>();
  for (const u of units) status.set(u.id, "pending");

  const readyOrSkip = (): { ready: TaskUnit[]; skipped: TaskUnit[] } => {
    const ready: TaskUnit[] = [];
    const skipped: TaskUnit[] = [];
    for (const u of units) {
      if (status.get(u.id) !== "pending") continue;
      const deps = u.deps ?? [];
      const bad = deps.filter((d) => {
        const s = status.get(d);
        return s === "failed" || s === "skipped";
      });
      if (bad.length) { skipped.push(u); continue; }
      const allDone = deps.every((d) => status.get(d) === "done");
      if (allDone) ready.push(u);
    }
    ready.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || a.id.localeCompare(b.id));
    return { ready, skipped };
  };

  const launchOne = async (unit: TaskUnit): Promise<void> => {
    status.set(unit.id, "running");
    onNotice?.(`[${unit.id}] avviata`);
    const startedAt = Date.now();
    const emit = (event: AgentEvent): void => onEvent?.(unit.id, event);
    try {
      const r = await runner(unit, { signal, emit, prerequisites: (unit.deps ?? []).map((id) => result.get(id)!) });
      status.set(unit.id, "done");
      result.set(unit.id, { id: unit.id, status: "done", summary: r.summary.trim(), startedAt, endedAt: Date.now() });
      onNotice?.(`[${unit.id}] completata`);
    } catch (err) {
      status.set(unit.id, "failed");
      result.set(unit.id, { id: unit.id, status: "failed", summary: "", error: (err as Error).message, startedAt, endedAt: Date.now() });
      onNotice?.(`[${unit.id}] FALLITA: ${(err as Error).message}`);
    }
  };

  const inFlight = new Set<Promise<void>>();
  const drainSkips = (): void => {
    for (;;) {
      const { skipped } = readyOrSkip();
      if (!skipped.length) break;
      for (const u of skipped) {
        status.set(u.id, "skipped");
        const blockedBy = (u.deps ?? []).filter((d) => {
          const s = status.get(d);
          return s === "failed" || s === "skipped";
        });
        result.set(u.id, { id: u.id, status: "skipped", summary: "", blockedBy });
        onNotice?.(`[${u.id}] saltata (bloccata da ${blockedBy.join(", ") || "?"})`);
      }
    }
  };

  for (;;) {
    if (signal.aborted) break;
    drainSkips();
    const { ready } = readyOrSkip();
    for (const u of ready) {
      if (inFlight.size >= limit) break;
      if (status.get(u.id) !== "pending") continue;
      if (spec.compatible && units.some((active) => status.get(active.id) === "running" && !spec.compatible!(u, active))) continue;
      const p = launchOne(u).finally(() => inFlight.delete(p));
      inFlight.add(p);
    }
    if (!inFlight.size) {
      const pendingLeft = units.some((u) => status.get(u.id) === "pending");
      if (!pendingLeft) break;
      drainSkips();
      const stillPending = units.some((u) => status.get(u.id) === "pending");
      const stillReady = readyOrSkip().ready.length > 0;
      if (stillPending && !stillReady) break;
      if (!stillReady) break;
      continue;
    }
    await Promise.race(inFlight);
  }
  await Promise.allSettled([...inFlight]);
  for (const u of units) {
    if (!result.has(u.id)) {
      const s = status.get(u.id) ?? "pending";
      result.set(u.id, { id: u.id, status: s === "running" ? "failed" : "skipped", summary: "", error: s === "running" ? "interrotta" : undefined });
    }
  }

  const results = units.map((u) => result.get(u.id)!);
  const done = results.filter((r) => r.status === "done").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const skipped = results.filter((r) => r.status === "skipped").length;
  return { results, ok: failed === 0 && skipped === 0, done, failed, skipped };
}

export function formatGranularReport(report: GranularLaunchReport): string {
  const mark: Record<TaskUnitStatus, string> = {
    done: "✓", failed: "✗", skipped: "⊘", running: "…", pending: "·",
  };
  const rows = report.results
    .map((r) => `@unit[${r.id}]: ${mark[r.status]} ${r.status}${r.error ? ` · errore: ${r.error}` : ""}${r.blockedBy?.length ? ` · bloccata da ${r.blockedBy.join(", ")}` : ""}`)
    .join("\n");
  return `[GRANULAR_LAUNCH]
@esito[totale]: ${report.done} done · ${report.failed} failed · ${report.skipped} skipped${report.ok ? " · OK" : ""}
${rows}`;
}
