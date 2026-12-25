import { LOCAL_PROVIDER_IDS } from "../providers/catalog.js";
import { canonicalProviderId } from "../providers/canonical-provider.js";
import { managedPolicy } from "./managed-policy.js";
import type { CompletionRequest, Provider, Usage } from "./types.js";

export interface BudgetLimits { readonly turns?: number; readonly tokens?: number; readonly costUsd?: number }
export type PriceLookup = (model: string, inputTokens: number, outputTokens: number) => Promise<number | undefined>;
type Used = Required<BudgetLimits>;
export interface BudgetWarning { readonly kind: keyof BudgetLimits; readonly threshold: number; readonly used: number; readonly limit: number }
type WarningListener = (warning: BudgetWarning) => void;

const UNUSED: Used = { turns: 0, tokens: 0, costUsd: 0 };
const VARIABLES: Readonly<Record<keyof BudgetLimits, string>> = { turns: "TALOS_LIMIT_TURNS", tokens: "TALOS_LIMIT_TOKENS", costUsd: "TALOS_LIMIT_COST" };
const PROVIDERS_REPORTING_COST: ReadonlySet<string> = new Set(["openrouter"]);
const WARNING_THRESHOLDS = [85, 70];
export const dollars = (value: number): string => String(Number(value.toFixed(value < 0.1 ? 4 : 2)));

export class RunBudgetError extends Error {
  override readonly name = "RunBudgetError";
}

export function budgetLimits(env: NodeJS.ProcessEnv): BudgetLimits | undefined {
  const managed = managedPolicy(env).limits ?? {};
  const limits = Object.fromEntries((Object.keys(VARIABLES) as (keyof BudgetLimits)[]).flatMap(kind => {
    const raw = env[VARIABLES[kind]]?.trim(), own = raw ? Number(raw) : undefined;
    if (own !== undefined && !(Number.isFinite(own) && own > 0)) throw new RunBudgetError(`${VARIABLES[kind]} deve essere un numero maggiore di zero`);
    const values = [own, managed[kind]].filter((value): value is number => value !== undefined);
    return values.length ? [[kind, Math.min(...values)]] : [];
  })) as BudgetLimits;
  return Object.keys(limits).length ? limits : undefined;
}

export async function listPrice(env: NodeJS.ProcessEnv, model: string, inputTokens: number, outputTokens: number): Promise<number | undefined> {
  const { loadModelRegistry } = await import("../providers/model-registry.js");
  const at = model.indexOf("/"), registry = await loadModelRegistry(env).catch(() => undefined);
  const price = registry?.estimateCost(canonicalProviderId(model.slice(0, at)) + model.slice(at), inputTokens, outputTokens);
  return price?.known ? price.totalCost : undefined;
}

export class RunBudget {
  private used: Used = UNUSED;
  private warned: BudgetLimits = {};
  private listener: WarningListener | undefined;
  private readonly metered = new WeakMap<Provider, Provider>();
  constructor(readonly limits: BudgetLimits, private readonly price: PriceLookup) {}

  get usage(): Used { return this.used; }
  restart(): void { this.used = UNUSED; this.warned = {}; }

  observe(listener: WarningListener): () => void {
    if (this.listener) return () => {};
    this.listener = listener;
    this.warn();
    return () => { this.listener = undefined; };
  }

  charge(providerId: string, model: string, usage: Usage): Promise<void> { return this.record(providerId, model, usage); }

  async affords(providerId: string, model: string, usage: Usage, times: number): Promise<boolean> {
    const { tokens, costUsd } = this.limits, input = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
    if (tokens !== undefined && this.used.tokens + (input + usage.outputTokens) * times >= tokens) return false;
    if (costUsd === undefined || LOCAL_PROVIDER_IDS.has(providerId)) return true;
    const cost = usage.costUsd ?? await this.price(model, input, usage.outputTokens);
    return cost !== undefined && this.used.costUsd + cost * times < costUsd;
  }

  reached(): string | undefined {
    const { turns, tokens, costUsd } = this.limits;
    if (turns !== undefined && this.used.turns >= turns) return `Tetto di turni raggiunto: ${this.used.turns} su ${turns}`;
    return this.spent(tokens, costUsd);
  }

  takeTurn(): string | undefined {
    const reason = this.reached();
    if (!reason) { this.used = { ...this.used, turns: this.used.turns + 1 }; this.warn(); }
    return reason;
  }

  meter(provider: Provider): Provider {
    if (this.limits.tokens === undefined && this.limits.costUsd === undefined) return provider;
    const known = this.metered.get(provider);
    if (known) return known;
    const own = Object.fromEntries(Object.keys(provider).map(key => [key, { enumerable: true, get: () => provider[key as keyof Provider] }]));
    const metered = Object.create(provider, { ...own, complete: { enumerable: true, value: async (request: CompletionRequest) => {
      const model = request.model.startsWith(`${provider.id}/`) ? request.model : `${provider.id}/${request.model}`;
      await this.admit(provider.id, model);
      const turn = await provider.complete(request);
      if (turn.usage) await this.record(provider.id, model, turn.usage);
      return turn;
    } } }) as Provider;
    this.metered.set(provider, metered);
    return metered;
  }

  private spent(tokens: number | undefined, costUsd: number | undefined): string | undefined {
    if (tokens !== undefined && this.used.tokens >= tokens) return `Tetto di token raggiunto: ${this.used.tokens} su ${tokens}`;
    if (costUsd !== undefined && this.used.costUsd >= costUsd) return `Tetto di spesa raggiunto: ${dollars(this.used.costUsd)} su ${dollars(costUsd)}`;
    return undefined;
  }

  private async admit(providerId: string, model: string): Promise<void> {
    const reason = this.spent(this.limits.tokens, this.limits.costUsd);
    if (reason) throw new RunBudgetError(reason);
    if (this.limits.costUsd === undefined || LOCAL_PROVIDER_IDS.has(providerId) || PROVIDERS_REPORTING_COST.has(providerId)) return;
    if (await this.price(model, 1, 1) === undefined) throw new RunBudgetError(`Tetto di spesa non applicabile: prezzo di ${model} sconosciuto`);
  }

  private async record(providerId: string, model: string, usage: Usage): Promise<void> {
    const input = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
    const cost = this.limits.costUsd === undefined || LOCAL_PROVIDER_IDS.has(providerId) ? 0 : usage.costUsd ?? await this.price(model, input, usage.outputTokens) ?? 0;
    this.used = { ...this.used, tokens: this.used.tokens + input + usage.outputTokens, costUsd: this.used.costUsd + cost };
    this.warn();
  }

  private warn(): void {
    if (!this.listener) return;
    for (const kind of Object.keys(VARIABLES) as (keyof BudgetLimits)[]) {
      const limit = this.limits[kind], used = this.used[kind];
      if (limit === undefined || used >= limit && (kind !== "turns" || limit === 1)) continue;
      const threshold = WARNING_THRESHOLDS.find(value => used * 100 >= limit * value);
      if (threshold === undefined || (this.warned[kind] ?? 0) >= threshold) continue;
      this.warned = { ...this.warned, [kind]: threshold };
      this.listener({ kind, threshold, used, limit });
    }
  }
}

export function runBudget(env: NodeJS.ProcessEnv): RunBudget | undefined {
  const limits = budgetLimits(env);
  return limits && new RunBudget(limits, (model, input, output) => listPrice(env, model, input, output));
}
