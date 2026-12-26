import { keepCacheWarm, type WarmCache } from "./cache-warm.js";
import { estimatedCost } from "./turn-metrics.js";
import type { EventSink, Usage } from "./types.js";
import { userSettings } from "./user-settings.js";

export interface FinishedTurn extends Omit<WarmCache, "rest" | "sink"> { readonly stays: () => boolean }

export function restingCacheCap(env: NodeJS.ProcessEnv): number | undefined {
  const typed = env["TALOS_CACHE_REST_USD"]?.trim(), cap = typed ? Number(typed) : userSettings(env)["cacheRestUsd"];
  return typeof cap === "number" && Number.isFinite(cap) && cap > 0 ? cap : undefined;
}

interface OpenChat { readonly session: unknown; readonly config: { readonly model: string; readonly effort?: string } }

export class RestingCache {
  private stopWarming: (() => void) | undefined;
  constructor(private readonly sink: EventSink) {}

  get active(): boolean { return this.stopWarming !== undefined; }

  keep({ stays, ...turn }: FinishedTurn): void {
    this.stop();
    const cap = restingCacheCap(turn.env);
    if (cap === undefined) return;
    const model = turn.request.model.startsWith(`${turn.provider.id}/`) ? turn.request.model : `${turn.provider.id}/${turn.request.model}`;
    const cost = (usage: Usage): number => estimatedCost(turn.env, model, usage) ?? Infinity;
    let used = 0, over = false, stopWarming: (() => void) | undefined;
    stopWarming = keepCacheWarm({ ...turn, request: { ...turn.request, signal: new AbortController().signal }, sink: this.sink, rest: {
      allows: expected => stays() && used + cost(expected) <= cap,
      spent: usage => { used += cost(usage); },
      ended: () => { over = true; if (this.stopWarming === stopWarming) this.stopWarming = undefined; },
    } });
    if (!over) this.stopWarming = stopWarming;
  }

  forChat(chat: OpenChat): Pick<RestingCache, "keep"> {
    const session = chat.session, { model, effort } = chat.config;
    this.stop();
    return { keep: turn => this.keep({ ...turn, stays: () => turn.stays() && chat.session === session && chat.config.model === model && chat.config.effort === effort }) };
  }

  stop(): void {
    this.stopWarming?.();
    this.stopWarming = undefined;
  }
}
