import { recordOrEmpty } from "../core/values.js";
export type ReasoningOption =
  | { readonly type: "effort"; readonly values: readonly string[] }
  | { readonly type: "toggle" }
  | { readonly type: "budget_tokens"; readonly min?: number; readonly max?: number };

export interface CatalogModel {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly family?: string;
  readonly reasoning?: boolean;
  readonly reasoningOptions?: readonly ReasoningOption[];
  readonly toolCall?: boolean;
  readonly structuredOutput?: boolean;
  readonly temperature?: boolean;
  readonly attachment?: boolean;
  readonly openWeights?: boolean;
  readonly inputModalities: readonly string[];
  readonly outputModalities: readonly string[];
  readonly context?: number;
  readonly inputLimit?: number;
  readonly outputLimit?: number;
  readonly cost: Readonly<Record<string, number>>;
  readonly releaseDate?: string;
  readonly updatedAt?: string;
  readonly knowledge?: string;
  readonly status?: string;
}

function cleanString(value: unknown): string | undefined {
  return typeof value === "string" ? value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, 4000) : undefined;
}
function nonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function boolOrUndefined(value: unknown): boolean | undefined { return typeof value === "boolean" ? value : undefined; }
function cleanStrings(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.flatMap(v => typeof v === "string" ? [cleanString(v)!] : []) : [];
}

export function catalogProvider(provider: string): string {
  return ({ "claude-code": "anthropic", chatgpt: "openai", gemini: "google", together: "togetherai", "amazon-bedrock-chat": "amazon-bedrock" } as Record<string, string>)[provider] ?? provider;
}

type ProviderSource = { readonly names: readonly string[]; readonly parse: (provider: string) => readonly CatalogModel[] };

export class ModelCatalog {
  private readonly source: ProviderSource;
  private readonly parsed = new Map<string, { readonly list: readonly CatalogModel[]; readonly byId: ReadonlyMap<string, CatalogModel> }>();
  private all: readonly CatalogModel[] | undefined;
  constructor(models: readonly CatalogModel[] = [], source?: ProviderSource) {
    this.source = source ?? eagerSource(models);
    if (!source) this.all = models;
  }
  get models(): readonly CatalogModel[] {
    return this.all ??= this.source.names.flatMap(name => this.provider(name).list);
  }
  get providers(): readonly string[] { return this.source.names; }
  hasModels(): boolean {
    return this.source.names.some(name => this.provider(name).list.length > 0);
  }
  get(fullModel: string): CatalogModel | undefined {
    const slash = fullModel.indexOf("/");
    if (slash < 0) return undefined;
    return this.provider(catalogProvider(fullModel.slice(0, slash))).byId.get(fullModel.slice(slash + 1));
  }
  list(provider: string): readonly CatalogModel[] {
    return this.provider(catalogProvider(provider)).list;
  }
  private provider(name: string): { readonly list: readonly CatalogModel[]; readonly byId: ReadonlyMap<string, CatalogModel> } {
    let entry = this.parsed.get(name);
    if (!entry) {
      const list = this.source.names.includes(name) ? this.source.parse(name) : [];
      entry = { list, byId: new Map(list.map(m => [m.id, m])) };
      this.parsed.set(name, entry);
    }
    return entry;
  }
}

function eagerSource(models: readonly CatalogModel[]): ProviderSource {
  const groups = new Map<string, CatalogModel[]>();
  for (const model of models) groups.set(model.provider, [...(groups.get(model.provider) ?? []), model]);
  return { names: [...groups.keys()], parse: provider => groups.get(provider) ?? [] };
}

export const CATALOG_PROVIDER_NAME = /^[a-zA-Z0-9_.-]+$/;

export function lazyModelCatalog(names: readonly string[], load: (provider: string) => unknown): ModelCatalog {
  return new ModelCatalog([], { names, parse: provider => {
    let raw: unknown;
    try { raw = load(provider); } catch { raw = undefined; }
    return parseCatalogModels(provider, raw);
  } });
}

export function parseModelCatalog(payload: unknown): ModelCatalog {
  const providers = recordOrEmpty(payload);
  return lazyModelCatalog(Object.keys(providers).filter(provider => CATALOG_PROVIDER_NAME.test(provider)), provider => providers[provider]);
}

function parseCatalogModels(provider: string, rawProvider: unknown): readonly CatalogModel[] {
  const out: CatalogModel[] = [];
  for (const [id, raw] of Object.entries(recordOrEmpty(recordOrEmpty(rawProvider)["models"]))) {
    if (!id || id.length > 256 || /[\s\x00-\x1f\x7f-\x9f]/.test(id)) continue;
    const m = recordOrEmpty(raw);
    if (!Object.keys(m).length) continue;
    const limit = recordOrEmpty(m["limit"]), modalities = recordOrEmpty(m["modalities"]);
    const options: ReasoningOption[] = [];
    if (Array.isArray(m["reasoning_options"])) for (const rawOption of m["reasoning_options"]) {
      const option = recordOrEmpty(rawOption);
      if (option["type"] === "effort") options.push({ type: "effort", values: cleanStrings(option["values"]) });
      if (option["type"] === "toggle") options.push({ type: "toggle" });
      if (option["type"] === "budget_tokens") options.push({ type: "budget_tokens", min: nonNegative(option["min"]), max: nonNegative(option["max"]) });
    }
    out.push({ provider, id, name: cleanString(m["name"]) ?? id,
      description: cleanString(m["description"]), family: cleanString(m["family"]),
      reasoning: boolOrUndefined(m["reasoning"]), reasoningOptions: Array.isArray(m["reasoning_options"]) ? options : undefined,
      toolCall: boolOrUndefined(m["tool_call"]), structuredOutput: boolOrUndefined(m["structured_output"]),
      temperature: boolOrUndefined(m["temperature"]), attachment: boolOrUndefined(m["attachment"]), openWeights: boolOrUndefined(m["open_weights"]),
      inputModalities: cleanStrings(modalities["input"]), outputModalities: cleanStrings(modalities["output"]),
      context: nonNegative(limit["context"]), inputLimit: nonNegative(limit["input"]), outputLimit: nonNegative(limit["output"]),
      cost: Object.fromEntries(Object.entries(recordOrEmpty(m["cost"])).flatMap(([k, v]) => nonNegative(v) === undefined ? [] : [[k, nonNegative(v)!]])),
      releaseDate: cleanString(m["release_date"]), updatedAt: cleanString(m["last_updated"]), knowledge: cleanString(m["knowledge"]), status: cleanString(m["status"]),
    });
  }
  return out;
}
