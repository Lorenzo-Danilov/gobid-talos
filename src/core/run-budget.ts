import { LOCAL_PROVIDER_IDS } from "../providers/catalog.js";
import { canonicalProviderId } from "../providers/canonical-provider.js";
import { managedPolicy } from "./managed-policy.js";
import { LIMIT_KINDS, savedLimits, saveLimit, validLimit, type BudgetLimits, type LimitChoices, type LimitKind, type LimitStatus } from "./run-limits.js";
import type { CompletionRequest, Provider, Usage } from "./types.js";

export type { BudgetLimits } from "./run-limits.js";
export interface LimitSource { readonly company: BudgetLimits; read(): BudgetLimits; write(kind: LimitKind, value: number | null): void }
export type PriceLookup = (model: string, inputTokens: number, outputTokens: number) => Promise<number | undefined>;
type Used = Required<BudgetLimits>;
export interface BudgetWarning { readonly kind: keyof BudgetLimits; readonly threshold: number; readonly used: number; readonly limit: number }
type WarningListener = (warning: BudgetWarning) => void;
interface Unpriced { readonly input: number; readonly output: number }

const UNUSED: Used = { turns: 0, tokens: 0, costUsd: 0 };
const VARIABLES: Readonly<Record<LimitKind, string>> = { turns: "TALOS_LIMIT_TURNS", tokens: "TALOS_LIMIT_TOKENS", costUsd: "TALOS_LIMIT_COST" };
const PROVIDERS_REPORTING_COST: ReadonlySet<string> = new Set(["openrouter"]);
const WARNING_THRESHOLDS = [85, 70];
export const dollars = (value: number): string => String(Number(value.toFixed(value < 0.1 ? 4 : 2)));

export class RunBudgetError extends Error {
  override readonly name = "RunBudgetError";
}

export function budgetLimits(env: NodeJS.ProcessEnv, session: LimitChoices = {}): BudgetLimits | undefined {
  const managed = managedPolicy(env).limits ?? {}, saved = savedLimits(env);
  const limits = Object.fromEntries(LIMIT_KINDS.flatMap(kind => {
    const raw = env[VARIABLES[kind]]?.trim(), typed = raw ? Number(raw) : undefined;
    if (typed !== undefined && !(Number.isFinite(typed) && typed > 0)) throw new RunBudgetError(`${VARIABLES[kind]} deve essere un numero maggiore di zero`);
    const own = session[kind] === undefined ? typed ?? saved[kind] : session[kind] ?? undefined;
    const values = [own, managed[kind]].filter((value): value is number => value !== undefined);
    return values.length ? [[kind, Math.min(...values)]] : [];
  })) as BudgetLimits;
  return Object.keys(limits).length ? limits : undefined;
}

export async function listPrice(env: NodeJS.ProcessEnv, model: string, inputTokens: number, outputTokens: number): Promise<number | undefined> {
  const { loadModelRegistry, publishedRegistry } = await import("../providers/model-registry.js");
  const at = model.indexOf("/"), provider = model.slice(0, at), name = model.slice(at + 1);
  const costIn = async (load: typeof publishedRegistry, id: string): Promise<number | undefined> => {
    const price = (await load(env).catch(() => undefined))?.estimateCost(canonicalProviderId(provider) + "/" + id, inputTokens, outputTokens);
    return price?.known ? price.totalCost : undefined;
  };
  const own = await costIn(loadModelRegistry, name);
  if (managedPolicy(env).limits?.costUsd === undefined) return own;
  const { sentModel } = await import("../providers/model-settings.js");
  const published = await Promise.all([name, sentModel(provider, name, env)].map(id => costIn(publishedRegistry, id)));
  const known = published.filter((cost): cost is number => cost !== undefined);
  return known.length === published.length ? Math.max(...known, own ?? 0) : undefined;
}

export function limitSource(env: NodeJS.ProcessEnv): LimitSource {
  let own = env, session: LimitChoices = {};
  return {
    company: managedPolicy(env).limits ?? {},
    read: () => budgetLimits(own, session) ?? {},
    write: (kind, value) => {
      if (!saveLimit(env, kind, value)) { session = { ...session, [kind]: value }; return; }
      const { [VARIABLES[kind]]: _replaced, ...rest } = own;
      own = rest;
    },
  };
}

export class RunBudget {
  private used: Used = UNUSED;
  private warned: BudgetLimits = {};
  private listener: WarningListener | undefined;
  private unpriced: ReadonlyMap<string, Unpriced> = new Map();
  private current: BudgetLimits;
  private readonly metered = new WeakMap<Provider, Provider>();
  constructor(limits: BudgetLimits, private readonly price: PriceLookup, private readonly source?: LimitSource) { this.current = limits; }

  get limits(): BudgetLimits { return this.current; }
  get usage(): Used { return this.used; }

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

  restart(): void {
    this.used = UNUSED;
    this.warned = {};
    this.unpriced = new Map();
    if (this.source) this.current = this.source.read();
  }

  status(): readonly LimitStatus[] {
    return LIMIT_KINDS.map(kind => {
      const limit = this.limits[kind], used = this.used[kind], company = this.source?.company[kind];
      return { kind, used, ...(limit === undefined ? {} : { limit, remaining: Math.max(0, limit - used) }), ...(company === undefined ? {} : { company }) };
    });
  }

  async change(kind: LimitKind, value: number | null): Promise<void> {
    if (value !== null && !validLimit(kind, value)) throw new RunBudgetError(kind === "costUsd" ? "Il tetto deve essere maggiore di zero" : "Il tetto deve essere un numero intero maggiore di zero");
    if (!this.source) throw new RunBudgetError("I tetti non si possono cambiare in questa sessione");
    this.source.write(kind, value);
    this.current = this.source.read();
    if (kind === "costUsd") await this.priceSpentSoFar();
    const { [kind]: _changed, ...rest } = this.warned;
    this.warned = rest;
    this.warn();
  }

  private async priceSpentSoFar(): Promise<void> {
    const pending = this.unpriced;
    this.unpriced = new Map();
    const costs = await Promise.all([...pending].map(([model, { input, output }]) => this.price(model, input, output)));
    this.used = { ...this.used, costUsd: this.used.costUsd + costs.reduce<number>((total, cost) => total + (cost ?? 0), 0) };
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
    if (!this.source && this.limits.tokens === undefined && this.limits.costUsd === undefined) return provider;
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

  private async listedCost(model: string, input: number, output: number): Promise<number> {
    if (this.limits.costUsd !== undefined) return await this.price(model, input, output) ?? 0;
    const before = this.unpriced.get(model) ?? { input: 0, output: 0 };
    this.unpriced = new Map(this.unpriced).set(model, { input: before.input + input, output: before.output + output });
    return 0;
  }

  private async record(providerId: string, model: string, usage: Usage): Promise<void> {
    const input = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
    const cost = LOCAL_PROVIDER_IDS.has(providerId) ? 0 : usage.costUsd ?? await this.listedCost(model, input, usage.outputTokens);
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

export function runBudget(env: NodeJS.ProcessEnv): RunBudget {
  const source = limitSource(env);
  return new RunBudget(source.read(), (model, input, output) => listPrice(env, model, input, output), source);
}
