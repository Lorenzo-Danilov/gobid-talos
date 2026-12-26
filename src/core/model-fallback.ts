import { quotaResetAt, rejectedQuotaWindows } from "../providers/quota-limits.js";
import { isNetworkError, isOverloadError, isTransientError, quotaExhausted } from "../providers/retry.js";
import type { AgentEvent, Message, ModelTurn, Provider } from "./types.js";

export type FallbackReason = "overload" | "quota";
export interface UsableModel { readonly provider: Provider; readonly modelId: string }
export interface ModelSwitch extends UsableModel { readonly from: string; readonly to: string; readonly reason: FallbackReason }

export const MAX_FALLBACK_MODELS = 3;
const OVERLOAD_PAUSE_MS = 5 * 60_000;
const QUOTA_PAUSE_MS = 15 * 60_000;
const paused = new Map<string, { readonly until: number; readonly reason: FallbackReason }>();

export function fallbackNames(setting: string | undefined): readonly string[] {
  const names = (setting ?? "").split(",").map(name => name.trim()).filter(name => name && !/^(?:off|none|no)$/i.test(name));
  return [...new Set(names)].slice(0, MAX_FALLBACK_MODELS);
}

export function forgetPausedModels(): void { paused.clear(); }

export function fallbackReason({ text, limits }: Pick<ModelTurn, "text" | "limits">): FallbackReason | undefined {
  if (quotaExhausted(text) || rejectedQuotaWindows(limits).length) return "quota";
  return isOverloadError(text) || isTransientError(text) && !isNetworkError(text) ? "overload" : undefined;
}

export const fullModelName = ({ provider, modelId }: UsableModel): string => modelId.startsWith(provider.id + "/") ? modelId : `${provider.id}/${modelId}`;

export class ModelFallback {
  private readonly reserves: readonly UsableModel[];
  readonly missing: readonly string[];
  private current: UsableModel;
  private waiting: readonly UsableModel[];

  constructor(private readonly primary: UsableModel, names: readonly string[], resolve: (name: string) => UsableModel | undefined, private readonly now: () => number = Date.now) {
    const found = names.map(name => ({ name, model: resolve(name) }));
    this.missing = found.filter(({ model }) => !model).map(({ name }) => name);
    this.reserves = found.flatMap(({ model }) => model && fullModelName(model) !== fullModelName(primary) ? [model] : []);
    this.current = primary;
    this.waiting = this.others();
  }

  get available(): boolean { return this.waiting.length > 0; }

  private others(): readonly UsableModel[] {
    return this.reserves.length ? [...this.reserves.filter(model => model !== this.current), this.primary] : [];
  }

  private pauseOf(model: UsableModel) {
    const pause = paused.get(fullModelName(model));
    return pause && pause.until > this.now() ? pause : undefined;
  }

  private take(reason: FallbackReason): ModelSwitch | undefined {
    const index = this.waiting.findIndex(model => model === this.primary || !this.pauseOf(model)), next = this.waiting[index];
    if (!next) return undefined;
    const from = fullModelName(this.current);
    this.waiting = this.waiting.slice(index + 1); this.current = next;
    return { ...next, from, to: fullModelName(next), reason };
  }

  start(): ModelSwitch | undefined {
    const pause = this.pauseOf(this.primary);
    return pause && this.reserves.some(model => !this.pauseOf(model)) ? this.take(pause.reason) : undefined;
  }

  next(failure: Pick<ModelTurn, "text" | "limits">): ModelSwitch | undefined {
    const reason = fallbackReason(failure);
    if (!reason || !this.available) return undefined;
    const until = reason === "quota" ? quotaResetAt(failure.limits) ?? this.now() + QUOTA_PAUSE_MS : this.now() + OVERLOAD_PAUSE_MS;
    paused.set(fullModelName(this.current), { until, reason });
    return this.take(reason);
  }

  succeeded(): void {
    paused.delete(fullModelName(this.current));
    this.waiting = this.others();
  }
}

export function fallbackStatus({ from, to, reason }: ModelSwitch): AgentEvent {
  const cause = reason === "quota" ? `Quota di ${from} finita` : `${from} non risponde per sovraccarico`;
  return { type: "status", category: "fallback", from, to, reason, label: `${cause}: continuo con ${to}` };
}

export const fallbackContinuation = (): Message => ({
  role: "user", origin: { kind: "system" }, isMeta: true, visibility: "hidden",
  content: [{ type: "text", text: "Il modello che stava rispondendo si e' interrotto a meta' risposta. "
    + "Continua ESATTAMENTE da dove si e' fermato, senza ripetere quanto gia' scritto e senza preamboli." }],
});
