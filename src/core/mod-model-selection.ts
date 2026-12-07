import type { ProviderRegistry } from "../providers/registry.js";
import {classifierCompatible,pricedClassifierModel,type ClassifierBudget} from './classifier-model-metadata.js';

const aliases = new Set(["haiku", "sonnet", "opus", "fable", "mythos"]);
const claudeFamilies = /^(?:haiku|sonnet|opus|fable|mythos)(?:[-.]|$)/;
function localModels(providers: ProviderRegistry, current: string): { provider: string; models: readonly string[] } {
  const selected = providers.resolve(current);
  if (!selected) throw new Error("Modello corrente non disponibile per la selezione ausiliaria");
  const vendor = selected.modelId.includes("/") ? selected.modelId.slice(0, selected.modelId.indexOf("/") + 1) : "";
  const models = selected.provider.models.filter(model => typeof model === "string" && model.trim() === model && model.length > 0
    && model.length < 512 && !/[\x00-\x20\x7f]/.test(model) && (!vendor || model.startsWith(vendor)));
  return { provider: selected.provider.id, models };
}
function newest(models: readonly string[]): string | undefined {
  const stable = models.filter(model => !/(?:preview|experimental|exp-)/i.test(model.split("/").at(-1)!));
  return [...(stable.length ? stable : models)].sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
}

export function auxiliaryModel(providers: ProviderRegistry, current: string, requested: unknown): string {
  if (typeof requested !== "string" || !requested.trim() || requested.length > 512 || /[\x00-\x20\x7f]/.test(requested)) throw new Error("Modello ausiliario non valido");
  if (!aliases.has(requested)) return providers.resolve(requested) ? requested : spokenModel(providers, current, requested) ?? requested;
  const local = localModels(providers, current);
  const model = newest(local.models.filter(model => new RegExp(`(?:^|[/_.-])${requested}(?:$|[_.-])`, "i").test(model.split("/").at(-1)!)));
  if (!model) throw new Error("Alias modello non disponibile nel provider corrente: " + requested);
  return local.provider + "/" + model;
}

function spokenModel(providers: ProviderRegistry, current: string, requested: string): string | undefined {
  if (requested.includes("/") || !providers.resolve(current)) return undefined;
  let wanted = requested.toLowerCase().replace(/[\s.]+/g, "-");
  if (claudeFamilies.test(wanted)) wanted = "claude-" + wanted;
  const local = localModels(providers, current);
  const model = local.models.find(model => model.split("/").at(-1)!.toLowerCase() === wanted)
    ?? newest(local.models.filter(model => new RegExp(`^${wanted.replace(/[^a-z0-9-]/g, "\\$&")}-\\d{8}$`).test(model.split("/").at(-1)!.toLowerCase())));
  return model ? local.provider + "/" + model : undefined;
}

export function classifierModel(providers: ProviderRegistry, current: string, explicit: unknown, configured?: string,budget:ClassifierBudget={}): string {
  if (explicit !== undefined) return auxiliaryModel(providers, current, explicit);
  if (configured?.trim()) {
    if (!configured.includes("/")) throw new Error("TALOS_MOD_CLASSIFIER_MODEL richiede provider/model");
    if (!providers.resolve(configured)) throw new Error("Provider del classificatore configurato non disponibile");
    return auxiliaryModel(providers, current, configured);
  }
  const local = localModels(providers, current);
  const eligible=local.models.filter(model=>classifierCompatible(budget.catalog?.get(local.provider+'/'+model),budget));
  const selected = providers.resolve(current)!;
  const priced=pricedClassifierModel(local.provider,eligible,selected.modelId,budget);
  if(priced)return local.provider+'/'+priced;
  const small = eligible.filter(model => /(?:^|[/_.-])(?:haiku|nano|mini|flash)(?:$|[_.-])/i.test(model.split("/").at(-1)!));
  const supported=small.filter(model=>budget.catalog?.get(local.provider+'/'+model)?.status?.toLowerCase()!=='deprecated');
  const family = selected.modelId.split("/").at(-1)?.match(/^(claude|gpt|gemini)(?:[_.-]|$)/i)?.[1]?.toLowerCase();
  const available=supported.length?supported:small;
  const related = family ? available.filter(model => model.split("/").at(-1)?.toLowerCase().startsWith(family + "-")) : [];
  const model = newest(related.length ? related : available);
  if(model)return local.provider+'/'+model;
  if(!classifierCompatible(budget.catalog?.get(selected.provider.id+'/'+selected.modelId),budget))throw Error('Nessun modello testuale pubblicato compatibile con il budget del classificatore');
  return selected.provider.id + "/" + selected.modelId;
}
