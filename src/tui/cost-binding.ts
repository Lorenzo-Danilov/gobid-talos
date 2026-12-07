import { CostTracker, type CostEstimate, type EstimateCostFn } from "./cost-tracker.js";

type Env = Record<string, string | undefined>;

interface RegistryLike {
  estimateCost(modelId: string, inputTokens: number, outputTokens: number): CostEstimate;
}

type LoadRegistry = (env: Env) => Promise<RegistryLike | null>;
export type ScheduleRegistryLoad = (start: () => void) => void;

const REGISTRY_MODULE = "../providers/model-registry.js";
export const REGISTRY_LOAD_DELAY_MS = 1500;

const defaultLoad: LoadRegistry = async (env) => {
  try {
    const mod = (await import(REGISTRY_MODULE)) as {
      loadModelRegistry?: (env: Env, opts?: unknown) => Promise<RegistryLike>;
    };
    if (typeof mod.loadModelRegistry !== "function") return null;
    return await mod.loadModelRegistry(env, {});
  } catch {
    return null;
  }
};

const afterStartup: ScheduleRegistryLoad = (start) => {
  setTimeout(start, REGISTRY_LOAD_DELAY_MS).unref?.();
};

export function createCostTracker(env: Env, load: LoadRegistry = defaultLoad, schedule: ScheduleRegistryLoad = afterStartup): CostTracker {
  let registry: RegistryLike | null = null;
  let started = false;
  const start = (): void => {
    if (started) return;
    started = true;
    void load(env).then((r) => { registry = r; }).catch(() => { registry = null; });
  };
  const unknown: CostEstimate = { inputCost: 0, outputCost: 0, totalCost: 0, known: false };
  const estimate: EstimateCostFn = (modelId, inputTokens, outputTokens) => {
    start();
    if (!registry) return unknown;
    try {
      return registry.estimateCost(modelId, inputTokens, outputTokens);
    } catch {
      return unknown;
    }
  };
  schedule(start);
  return new CostTracker(estimate);
}
