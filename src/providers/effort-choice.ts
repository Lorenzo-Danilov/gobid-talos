import type { Harness } from "../core/bootstrap.js";
import { loadCustomProviders } from "../core/custom-providers.js";
import { envText, scopedEnvName } from "../core/env-paths.js";
import { BEDROCK_ID, VERTEX_ID } from "./anthropic-cloud.js";
import { PROVIDER_CATALOG } from "./catalog.js";
import { compatReasoningField, responsesReasoningEffort } from "./effort.js";
import type { CatalogModel } from "./model-catalog.js";
import { modelEfforts } from "./model-effort.js";
import { loadModelsDev, modelCapabilities } from "./models-dev.js";

const CATALOG_WAIT_MS = 3000;

export interface EffortRefusal {
  readonly model: string;
  readonly effort: string;
  readonly allowed: readonly string[];
}

export type EffortCheckTarget = Pick<Harness, "config" | "providers" | "env">;
type ModelLookup = (model: string) => Promise<CatalogModel | undefined>;

export function refusedEffort(model: string, effort: string, metadata?: CatalogModel): EffortRefusal | null {
  const allowed = modelEfforts(model, metadata).filter(level => level !== "");
  return allowed.some(level => level === effort) ? null : { model, effort, allowed };
}

function sentAnyway(provider: string, modelId: string, effort: string, env: NodeJS.ProcessEnv): boolean {
  if (provider === "chatgpt") return responsesReasoningEffort(modelId, effort, env) !== null;
  const endpoint = envText(env, scopedEnvName(provider, "BASE_URL")) || loadCustomProviders(env).find(item => item.id === provider)?.baseUrl
    || PROVIDER_CATALOG.find(item => item.id === provider && item.kind === "openai")?.baseUrl;
  return Boolean(endpoint) && compatReasoningField(endpoint!, effort, env, modelId) !== null;
}

export async function checkEffortChoice(target: EffortCheckTarget, effort: string, lookup?: ModelLookup): Promise<EffortRefusal | null> {
  const resolved = target.providers.resolve(target.config.model);
  if (!resolved) return null;
  const { provider: { id }, modelId } = resolved, shown = `${id}/${modelId}`;
  const model = [BEDROCK_ID, VERTEX_ID].includes(id) ? `anthropic/${modelId}` : shown;
  const find: ModelLookup = lookup ?? (async name => (await loadModelsDev(target.env, { timeoutMs: CATALOG_WAIT_MS })).get(name));
  const known = modelCapabilities(model, target.env);
  const metadata = known ?? (refusedEffort(model, effort) ? await find(model).catch(() => undefined) : undefined);
  const refusal = refusedEffort(model, effort, metadata);
  if (!refusal || !metadata && !refusal.allowed.length && sentAnyway(id, modelId, effort, target.env)) return null;
  return { ...refusal, model: shown };
}
