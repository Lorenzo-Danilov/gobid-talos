import { errorText } from "../core/values.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import { MiddlewareDiagnostics } from "./middleware-diagnostics.js";

export type MiddlewareData = Record<string, unknown>;
export type MiddlewareTier = "prepend" | "user" | "append" | "builtin" | "core";
export interface MiddlewareNext {
  readonly error?: { readonly kind: "throw" | "timeout" | "re-entry"; readonly message?: string; readonly budget: number; readonly cause?: "rewritten" | "lent" };
  readonly called?: boolean;
  (input: MiddlewareData): Promise<unknown>;
  to(input: MiddlewareData, tier: MiddlewareTier): Promise<unknown>;
  readonly signal: AbortSignal;
  readonly event: string;
  readonly origin: { readonly plugin: string; readonly tier: MiddlewareTier };
  readonly budget: { readonly ms: number; readonly remainingMs: number };
  readonly trace: readonly MiddlewareData[];
  is(pattern: string, input?: unknown): boolean;
}
export type MiddlewareHandler = (input: MiddlewareData, next: MiddlewareNext) => Promise<unknown> | unknown;
interface Entry { readonly plugin: string; readonly tier: MiddlewareTier; readonly event: string; readonly handler: MiddlewareHandler; readonly catcher?: MiddlewareHandler; readonly failureMode?: "absent"; readonly signal: AbortSignal; readonly when?: (input: MiddlewareData) => boolean }
interface Frame { readonly entry?: Entry; readonly event: string; readonly owner?: string; readonly recovery?: boolean; active: boolean; pause<T>(fn: () => Promise<T>): Promise<T> }
const active = new AsyncLocalStorage<readonly Frame[]>();
const origins = new AsyncLocalStorage<MiddlewareNext["origin"]>();
const reentryCauses = new AsyncLocalStorage<"rewritten" | "lent">();
const tiers: readonly MiddlewareTier[] = ["prepend", "user", "append", "builtin", "core"];
const authority = (tier: MiddlewareTier) => tier === "prepend" ? 3 : tier === "append" ? 2 : 1;
export function frozenMiddlewareData<T>(input: T): T {
  const value = structuredClone(input);
  const freeze = (node: unknown): void => { if (node && typeof node === "object" && !Object.isFrozen(node)) { Object.freeze(node); for (const child of Object.values(node)) freeze(child); } };
  freeze(value); return value;
}

export class MiddlewareRegistry {
  private entries: readonly Entry[] = [];
  private generation = 0;
  private readonly changes = new Set<() => void>();
  subscribeChanges(listener: () => void): () => void {this.changes.add(listener);return () => {this.changes.delete(listener);};}
  private raiseUiFault(event: string, value: MiddlewareData, plugin: string, error: unknown): void {
    if (!event.startsWith("ui.") || event === "ui.fault" || !this.has("ui.fault")) return;
    const phase = event === "ui.render" || event === "ui.resolve" ? "render" : "run";
    const input = { surface: String(value.surface ?? "terminal"), component: String(value.component ?? ""), requestId: String(value.requestId ?? ""),
      element: String(value.element ?? value.component ?? ""), module: plugin, phase, reason: (errorText(error)).slice(0, 2000) };
    const life = new AbortController(); setTimeout(() => life.abort(), 5000).unref?.();
    queueMicrotask(() => { void this.dispatch("ui.fault", input, async () => undefined, { signal: life.signal }).catch(() => {}).finally(() => life.abort()); });
  }
  private changed(): void {this.generation++;for(const listener of this.changes){try{listener();}catch{}}}
  get revision(): number { return this.generation; }
  private readonly diagnosticStore = new MiddlewareDiagnostics();
  diagnostics() { return this.diagnosticStore.snapshot(); }
  skippedHooks() { return this.diagnosticStore.skipped(); }
  skipped(plugin: string, event: string, error: unknown): void { this.diagnosticStore.skip(plugin, event, error); }
  register(event: string, handler: MiddlewareHandler, options: { plugin: string; signal: AbortSignal; tier?: Exclude<MiddlewareTier, "core">; when?: (input: MiddlewareData) => boolean; catcher?: MiddlewareHandler; failureMode?: "absent" }): () => void {
    options.signal.throwIfAborted();
    const controller = new AbortController();
    const entry: Entry = { event, handler, catcher: options.catcher, failureMode: options.failureMode, plugin: options.plugin, tier: options.tier ?? "user", signal: AbortSignal.any([options.signal, controller.signal]), when: options.when };
    this.entries = [...this.entries, entry]; this.changed();
    const remove = () => { this.entries = this.entries.filter(value => value !== entry); this.changed(); options.signal.removeEventListener("abort", remove); controller.abort(); };
    options.signal.addEventListener("abort", remove, { once: true }); return remove;
  }
  has(event: string): boolean { return this.entries.some(entry => entry.event === event && !entry.signal.aborted); }
  owners(event:string,input:MiddlewareData):readonly string[]{return [...new Set(this.entries.filter(entry=>entry.event===event&&!entry.signal.aborted&&(!entry.when||entry.when(input))).map(entry=>entry.plugin))];}
  matches(event:string,input:MiddlewareData):boolean{return this.entries.some(entry=>entry.event===event&&!entry.signal.aborted&&(!entry.when||entry.when(input)));}
  isDispatching(event: string): boolean { return (active.getStore() ?? []).some(frame => frame.active && frame.event === event); }
  currentOwner(): string | undefined { return (active.getStore() ?? []).filter(frame => frame.active).at(-1)?.owner; }
  withOrigin<T>(origin: MiddlewareNext["origin"], fn: () => Promise<T>): Promise<T> { return origins.run(origin, fn); }
  currentOrigin(): MiddlewareNext["origin"] { return origins.getStore() ?? { plugin: "engine", tier: "core" }; }
  withLentCall<T>(fn: () => Promise<T>): Promise<T> { return reentryCauses.getStore() === "rewritten" ? fn() : reentryCauses.run("lent", fn); }
  withRewrittenCall<T>(fn: () => Promise<T>): Promise<T> { return reentryCauses.run("rewritten", fn); }
  async suspend<T>(fn: () => Promise<T>): Promise<T> {
    const frame = (active.getStore() ?? []).filter(frame => frame.active && frame.entry).at(-1);
    return frame ? frame.pause(fn) : fn();
  }
  async dispatch(event: string, input: MiddlewareData, core: (value: MiddlewareData, signal: AbortSignal) => Promise<unknown>,
    options: { signal: AbortSignal; origin?: MiddlewareNext["origin"]; owner?: string; onlyPlugin?: string; reentryPlugin?: string; budgetMs?: number; catchMs?: number; validateResult?: (result: unknown) => void } ): Promise<unknown> {
    return this.suspend(async () => {
      const prior = (active.getStore() ?? []).filter(frame => frame.active), root = new AbortController();
      const signal = AbortSignal.any([options.signal, root.signal]); signal.throwIfAborted();
      const chain = this.entries.filter(entry => entry.event === event && !entry.signal.aborted
        && (options.onlyPlugin === undefined || entry.plugin === options.onlyPlugin)
        && !(options.reentryPlugin === entry.plugin && !entry.catcher)
        && !prior.some(frame => frame.entry === entry && (frame.recovery || !entry.catcher)))
        .map((entry, index) => ({ entry, index })).sort((a, b) => tiers.indexOf(a.entry.tier) - tiers.indexOf(b.entry.tier) || a.index - b.index).map(row => row.entry);
      if (prior.length > 64) throw new Error("Limite di re-entry middleware raggiunto");
      const origin = Object.freeze({ ...(options.origin ?? origins.getStore() ?? { plugin: "engine", tier: "core" as const }) });
      const trace: MiddlewareData[] = []; let calls = 0;
      const dispatch = async (index: number, value: MiddlewareData, callerSignal = signal): Promise<unknown> => {
        callerSignal.throwIfAborted();
        if (++calls > 256) throw new Error("Troppe continuazioni middleware");
        const entry = chain[index];
        if (!entry) {
          const run = () => core(value, callerSignal);
          const result = await (["tool.call", "agent.spawn"].includes(event) && !isDeepStrictEqual(value, input) ? this.withRewrittenCall(run) : run());
          options.validateResult?.(result);
          trace.push(Object.freeze({ plugin: "engine", tier: "core", state: "returned" })); return result;
        }
        if (entry.signal.aborted) return dispatch(index + 1, value, callerSignal);
        if (entry.when && !entry.when(value)) return dispatch(index + 1, value, callerSignal);
        let lastCall: Promise<unknown> | undefined, timedOut = false;
        const invoke = async (handler: MiddlewareHandler, ms: number, failure?: MiddlewareNext["error"]): Promise<unknown> => {
        const controller = new AbortController(), bound = AbortSignal.any([callerSignal, controller.signal, entry.signal]);
        let remaining = ms, started = Date.now(), pauses = 0, expired = false, timer: ReturnType<typeof setTimeout> | undefined;
        let observation: ReturnType<MiddlewareDiagnostics["observe"]> | undefined;
        let rejectTimeout!: (error: Error) => void;
        const timeout = new Promise<never>((_, reject) => { rejectTimeout = reject; });
        const stop = () => { if (timer) clearTimeout(timer); timer = undefined; if (!pauses) remaining -= Date.now() - started; };
        const start = () => {
          const expire = () => { const error = new Error(`Timeout middleware ${entry.plugin}: ${event}`); timedOut = true; expired = true; controller.abort(error); rejectTimeout(error); };
          started = Date.now(); if (remaining <= 0) expire(); else timer = setTimeout(expire, remaining);
        };
        const frame: Frame = { entry, event, owner: options.owner, recovery: Boolean(failure), active: true, pause: async fn => {
          if (!frame.active) throw new Error("Continuazione middleware scaduta");
          if (!pauses) stop(); pauses++;
          try { return await fn(); } finally { pauses--; if (!pauses && frame.active) start(); }
        } };
        const continueAt = (cursor: number, nextInput: MiddlewareData): Promise<unknown> => {
          if (failure && lastCall) return lastCall;
          lastCall = dispatch(cursor, nextInput, bound);
          void lastCall.catch(() => {});
          return lastCall;
        };
        const next = Object.assign((nextInput: MiddlewareData) => frame.pause(() => continueAt(index + 1, nextInput)), {
          signal: bound, event, origin,
          ...(failure ? { error: Object.freeze(failure), called: Boolean(lastCall) } : {}),
          is: (pattern: string) => pattern === "*" || pattern === event || pattern.endsWith(".*") && event.startsWith(pattern.slice(0, -1)),
          to: (nextInput: MiddlewareData, tier: MiddlewareTier) => frame.pause(() => {
            if (failure && lastCall) return lastCall;
            if (!["prepend", "append"].includes(entry.tier)) throw new Error("next.to richiede autorità di un tier gestito");
            const target = tiers.indexOf(tier);
            if (target < 0 || ["prepend", "user"].includes(tier) || target <= tiers.indexOf(entry.tier)) throw new Error("Tier middleware di destinazione non valido");
            let cursor = index + 1;
            while (chain[cursor] && tiers.indexOf(chain[cursor]!.tier) < target) {
              if (authority(chain[cursor]!.tier) > authority(entry.tier)) throw new Error("next.to non può saltare un tier con più autorità");
              trace.push(Object.freeze({ plugin: chain[cursor]!.plugin, tier: chain[cursor]!.tier, state: "skipped" })); cursor++;
            }
            return continueAt(cursor, nextInput);
          }),
          budget: Object.freeze({ ms, get remainingMs() { return Math.max(0, remaining - (pauses ? 0 : Date.now() - started)); } }),
          get trace() { return Object.freeze([...trace]); },
        }) as MiddlewareNext;
        Object.defineProperty(next, "trace", { get: () => Object.freeze([...trace]) });
        let rejectAbort!: (reason: unknown) => void;
        const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
        const onAbort = () => rejectAbort(bound.reason ?? new Error("Middleware interrotto"));
        bound.addEventListener("abort", onAbort, { once: true });
        start();
        try {
          const result = await active.run([...prior, ...((active.getStore() ?? []).filter(item => item.active && !prior.includes(item))), frame],
            () => {
              const task = Promise.resolve().then(() => handler(frozenMiddlewareData(value), next));
              observation = this.diagnosticStore.observe(task, { plugin: entry.plugin, event, phase: failure ? "catch" : "handler" });
              return Promise.race([task, timeout, aborted]);
            });
          if (result !== undefined) options.validateResult?.(result);
          return result;
        }
        finally {
          frame.active = false; stop(); bound.removeEventListener("abort", onAbort); controller.abort();
          observation?.abandon(expired ? "timeout" : entry.signal.aborted ? "unloaded" : "cancelled");
        }
        };
        if (options.reentryPlugin === entry.plugin || prior.some(frame => frame.entry === entry)) {
          const budget = options.catchMs ?? 1000, cause = reentryCauses.getStore();
          trace.unshift(Object.freeze({ plugin: entry.plugin, tier: entry.tier, state: "re-entry", ...(cause ? { cause } : {}) }));
          try {
            const recovered = await invoke(entry.catcher!, budget, { kind: "re-entry", budget, ...(cause ? { cause } : {}) });
            if (recovered !== undefined) return recovered;
          } catch (error) { if (callerSignal.aborted || entry.signal.aborted) throw error; }
          return lastCall ?? dispatch(index + 1, value, callerSignal);
        }
        try {
          const result = await invoke(entry.handler, options.budgetMs ?? 10000);
          trace.unshift(Object.freeze({ plugin: entry.plugin, tier: entry.tier, state: "returned" }));
          return result === undefined ? lastCall ?? dispatch(index + 1, value, callerSignal) : result;
        } catch (error) {
          trace.unshift(Object.freeze({ plugin: entry.plugin, tier: entry.tier, state: "threw" }));
          if (callerSignal.aborted || entry.signal.aborted) throw error;
          this.raiseUiFault(event, value, entry.plugin, error);
          if (!entry.catcher) this.skipped(entry.plugin, event, error);
          if (!entry.catcher) {
            if (entry.failureMode === "absent") return lastCall ?? dispatch(index + 1, value, callerSignal);
            throw error;
          }
          const budget = options.catchMs ?? 1000;
          try {
            const recovered = await invoke(entry.catcher, budget, { kind: timedOut ? "timeout" : "throw", message: String(error instanceof Error ? error.message : error), budget });
            if (recovered !== undefined) return recovered;
          } catch (failed) { this.skipped(entry.plugin, event, failed); }
          return lastCall ?? dispatch(index + 1, value, callerSignal);
        }
      };
      const rootFrame: Frame = { event, owner: options.owner, active: true, pause: fn => fn() };
      try { return await active.run([...prior, rootFrame], () => dispatch(0, input)); }
      finally { rootFrame.active = false; root.abort(); }
    });
  }
}
