import { publishedCatalog } from "./models-dev.js";
import { modelSettings, type ModelSetting } from "./model-settings.js";
import { canonicalProviderId } from "./canonical-provider.js";

import {
  fetchOpenRouterModels,
  type OpenRouterModel,
} from "./openrouter.js";

export interface ModelInfo {
  readonly id: string;
  readonly name?: string;
  readonly contextLength?: number;
  readonly inputPricePerM?: number;
  readonly outputPricePerM?: number;
}

export interface CostEstimate {
  readonly inputCost: number;
  readonly outputCost: number;
  readonly totalCost: number;
  readonly known: boolean;
}

export function toModelInfo(m: OpenRouterModel): ModelInfo {
  return {
    id: m.id,
    name: m.name,
    contextLength: m.contextLength,
    inputPricePerM: m.promptPrice,
    outputPricePerM: m.completionPrice,
  };
}

function costFor(tokens: number, pricePerM: number | undefined): number {
  if (!pricePerM || !Number.isFinite(tokens) || tokens <= 0) return 0;
  return (tokens / 1_000_000) * pricePerM;
}

export class ModelRegistry {
  private readonly byId: ReadonlyMap<string, ModelInfo>;
  private readonly ordered: readonly ModelInfo[];

  constructor(models: readonly ModelInfo[] = [], private readonly legacyOpenRouterAlias = true) {
    const map = new Map<string, ModelInfo>();
    for (const m of models) {
      if (m.id && !map.has(m.id)) map.set(m.id, m);
    }
    this.ordered = [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
    this.byId = map;
  }

  get size(): number {
    return this.byId.size;
  }

  isEmpty(): boolean {
    return this.byId.size === 0;
  }

  get(id: string): ModelInfo | undefined {
    if (!id) return undefined;
    const direct = this.byId.get(id);
    if (direct) return direct;
    const stripped = this.legacyOpenRouterAlias && id.startsWith("openrouter/") ? id.slice("openrouter/".length) : undefined;
    return stripped ? this.byId.get(stripped) : undefined;
  }

  has(id: string): boolean {
    return this.get(id) !== undefined;
  }

  list(): readonly ModelInfo[] {
    return this.ordered;
  }

  ids(): readonly string[] {
    return this.ordered.map((m) => m.id);
  }

  search(query: string): readonly ModelInfo[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.ordered;
    const terms = q.split(/\s+/).filter(Boolean);
    return this.ordered.filter((m) => {
      const hay = `${m.id} ${m.name ?? ""}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }

  pricing(id: string): { readonly input?: number; readonly output?: number } | undefined {
    const m = this.get(id);
    if (!m) return undefined;
    return { input: m.inputPricePerM, output: m.outputPricePerM };
  }

  estimateCost(id: string, inputTokens: number, outputTokens: number): CostEstimate {
    const m = this.get(id);
    const hasPricing = !!m && (m.inputPricePerM !== undefined || m.outputPricePerM !== undefined);
    const inputCost = costFor(inputTokens, m?.inputPricePerM);
    const outputCost = costFor(outputTokens, m?.outputPricePerM);
    return {
      inputCost,
      outputCost,
      totalCost: inputCost + outputCost,
      known: hasPricing,
    };
  }
}

let cachedRegistry: ModelRegistry | null = null;
let inflight: Promise<ModelRegistry> | null = null;

function ownPrices(registry: ModelRegistry, settings: readonly ModelSetting[]): readonly ModelInfo[] {
  return settings.flatMap(({ name, cost }) => {
    if (!cost) return [];
    const slash = name.indexOf("/"), known = registry.get(canonicalProviderId(name.slice(0, slash)) + name.slice(slash)) ?? registry.get(name);
    const info = { ...known, inputPricePerM: cost["input"] ?? known?.inputPricePerM, outputPricePerM: cost["output"] ?? known?.outputPricePerM };
    return [...new Set([name, canonicalProviderId(name.slice(0, slash)) + name.slice(slash)])].map(id => ({ ...info, id }));
  });
}

let adjusted: { readonly base: ModelRegistry; readonly settings: readonly ModelSetting[]; readonly registry: ModelRegistry } | undefined;
export async function loadModelRegistry(
  env: NodeJS.ProcessEnv = process.env,
  opts: { readonly force?: boolean; readonly timeoutMs?: number } = {},
): Promise<ModelRegistry> {
  const base = await publishedRegistry(env, opts), settings = modelSettings(env);
  if (!settings.some(setting => setting.cost)) return base;
  if (adjusted?.base !== base || adjusted.settings !== settings)
    adjusted = { base, settings, registry: new ModelRegistry([...ownPrices(base, settings), ...base.list()], false) };
  return adjusted.registry;
}

export async function publishedRegistry(env: NodeJS.ProcessEnv, opts: { readonly force?: boolean; readonly timeoutMs?: number } = {}): Promise<ModelRegistry> {
  if (cachedRegistry && !opts.force) return cachedRegistry;
  if (inflight && !opts.force) return inflight;
  const run = (async (): Promise<ModelRegistry> => {
    try {
      const [raw, catalog] = await Promise.all([fetchOpenRouterModels(env, opts), publishedCatalog(env, opts)]);
      const reg = new ModelRegistry([
        ...catalog.models.map(m => ({ id: `${m.provider}/${m.id}`, name: m.name, contextLength: m.context,
          inputPricePerM: m.cost["input"], outputPricePerM: m.cost["output"] })),
        ...raw.map(m => ({ ...toModelInfo(m), id: `openrouter/${m.id}` })),
      ], false);
      if (!reg.isEmpty()) cachedRegistry = reg;
      return cachedRegistry ?? reg;
    } finally {
      inflight = null;
    }
  })();
  inflight = run;
  return run;
}

export function modelRegistryFrom(models: readonly OpenRouterModel[]): ModelRegistry {
  return new ModelRegistry(models.map(toModelInfo));
}

export function _resetModelRegistry(): void {
  cachedRegistry = null;
  inflight = null;
  adjusted = undefined;
}
