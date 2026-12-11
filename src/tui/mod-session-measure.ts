import type { MiddlewareRegistry } from "../extensions/middleware.js";
import { LatestModEvent } from "./mod-prompt-change.js";

const UNITS = ["context", "rateLimits", "cost"] as const;
type Usage = { context?: unknown; rateLimits?: unknown; cost?: unknown };

const byRegistry = new WeakMap<MiddlewareRegistry, ModSessionMeasure>();
export function sessionMeasureFor(registry: MiddlewareRegistry, usage: () => Usage | undefined): ModSessionMeasure {
  let measure = byRegistry.get(registry);
  if (!measure) { measure = new ModSessionMeasure(registry, new AbortController().signal, usage); byRegistry.set(registry, measure); }
  return measure;
}

export class ModSessionMeasure {
  private readonly feed: LatestModEvent<Record<string, unknown>>;
  private previous: Record<string, string> = {};
  constructor(private readonly registry: MiddlewareRegistry, lifetime: AbortSignal, private readonly usage: () => Usage | undefined) {
    this.feed = new LatestModEvent(registry, "session.measure", lifetime);
  }

  observe(): void {
    if (!this.registry.has("session.measure")) return;
    let figures: Usage | undefined;
    try { figures = this.usage(); } catch { return; }
    if (!figures?.context) return;
    const current = Object.fromEntries(UNITS.map(unit => [unit, JSON.stringify(figures![unit] ?? null)]));
    const changed = UNITS.filter(unit => current[unit] !== this.previous[unit]);
    this.previous = current;
    if (!changed.length) return;
    this.feed.push({ context: figures.context, rateLimits: figures.rateLimits ?? [], ...(figures.cost ? { cost: figures.cost } : {}), changed: [...changed] });
  }
}
