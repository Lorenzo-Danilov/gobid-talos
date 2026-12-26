import { parseTokenCount } from "../core/context-policy.js";
import { managedPolicy } from "../core/managed-policy.js";
import { userSettings } from "../core/user-settings.js";
import { recordOrEmpty } from "../core/values.js";
import { catalogProvider, ModelCatalog, type CatalogModel } from "./model-catalog.js";

export interface ModelSetting {
  readonly name: string;
  readonly context?: number;
  readonly output?: number;
  readonly cost?: Readonly<Record<string, number>>;
  readonly temperature?: number;
  readonly efforts?: readonly string[];
  readonly params?: Readonly<Record<string, unknown>>;
  readonly alias?: string;
  readonly sendAs?: string;
}

const NONE: readonly ModelSetting[] = [];
const PRICES = { input: "input", output: "output", cacheRead: "cache_read", cacheWrite: "cache_write" } as const;
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const RESERVED = new Set(["model", "models", "route", "preset", "provider", "messages", "input", "instructions", "system", "prompt", "previous_response_id", "tools", "tool_choice",
  "functions", "function_call", "plugins", "mcp_servers", "web_search_options", "stream", "stream_options", "n", "max_tokens", "max_completion_tokens", "max_output_tokens"]);
const REASONING = /reason|think|effort|output_config|extra_body|chat_template/i;
const parsed = new WeakMap<object, readonly ModelSetting[]>();

const amount = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
const label = (value: unknown, allowed: RegExp): string | undefined => typeof value === "string" && allowed.test(value.trim()) ? value.trim() : undefined;
const canonical = (model: string): string => { const slash = model.indexOf("/"); return catalogProvider(model.slice(0, slash)) + model.slice(slash); };
const idOf = (model: string): string => model.slice(model.indexOf("/") + 1);

function parseSetting(name: string, value: unknown): ModelSetting {
  const raw = recordOrEmpty(value), price = recordOrEmpty(raw["price"]);
  const cost = Object.fromEntries(Object.entries(PRICES).flatMap(([key, field]) => amount(price[key]) === undefined ? [] : [[field, amount(price[key])!]]));
  const params = Object.fromEntries(Object.entries(recordOrEmpty(raw["params"])).filter(([key]) => !RESERVED.has(key.toLowerCase())));
  const efforts = Array.isArray(raw["efforts"]) ? EFFORTS.filter(level => (raw["efforts"] as unknown[]).includes(level)) : undefined;
  return { name, context: parseTokenCount(raw["contextWindow"]), output: parseTokenCount(raw["maxOutput"]), ...(Object.keys(cost).length ? { cost } : {}),
    temperature: amount(raw["temperature"]), efforts, ...(Object.keys(params).length ? { params } : {}),
    alias: label(raw["alias"], /^[\w.-]{1,64}$/), sendAs: label(raw["sendAs"], /^\S{1,512}$/) };
}

export function modelSettings(env: NodeJS.ProcessEnv): readonly ModelSetting[] {
  let settings: Readonly<Record<string, unknown>>;
  try { settings = userSettings(env); } catch { return NONE; }
  const known = parsed.get(settings);
  if (known) return known;
  const list = Object.entries(recordOrEmpty(settings["models"])).filter(([name]) => name.indexOf("/") > 0).map(([name, value]) => parseSetting(name, value));
  parsed.set(settings, list);
  return list;
}

export function modelSetting(model: string, env: NodeJS.ProcessEnv = process.env): ModelSetting | undefined {
  const list = modelSettings(env);
  return list.length && model.includes("/") ? list.find(item => item.name === model) ?? list.find(item => canonical(item.name) === canonical(model)) : undefined;
}

export function aliasedModel(alias: string, env: NodeJS.ProcessEnv): string | undefined {
  return modelSettings(env).find(item => item.alias === alias)?.name;
}

export function limitSetting(model: string, field: "context" | "output", env: NodeJS.ProcessEnv = process.env): number | undefined {
  const list = modelSettings(env);
  if (!list.length) return undefined;
  const own = modelSetting(model, env);
  if (own) return own[field];
  const limits = list.filter(item => item.alias === model || idOf(item.name) === model).flatMap(item => item[field] ?? []);
  return limits.length ? Math.min(...limits) : undefined;
}

function adjusted(model: CatalogModel, setting: ModelSetting): CatalogModel {
  return { ...model, ...(setting.context ? { context: setting.context, inputLimit: undefined } : {}), ...(setting.output ? { outputLimit: setting.output } : {}),
    ...(setting.cost ? { cost: { ...model.cost, ...setting.cost } } : {}),
    ...(setting.efforts ? { reasoning: setting.efforts.length > 0, reasoningOptions: [{ type: "effort", values: setting.efforts }] } : {}) };
}

function adjustedCatalog(catalog: ModelCatalog, settings: readonly ModelSetting[]): ModelCatalog {
  const byName = new Map(settings.map(setting => [canonical(setting.name), setting]));
  const names = new Set([...catalog.providers, ...[...byName.keys()].map(name => name.slice(0, name.indexOf("/")))]);
  return new ModelCatalog([], { names: [...names], parse: provider => {
    const known = catalog.list(provider), ids = new Set(known.map(model => model.id));
    const added = [...byName.keys()].filter(name => name.startsWith(provider + "/") && !ids.has(idOf(name)))
      .map((name): CatalogModel => ({ provider, id: idOf(name), name: idOf(name), inputModalities: [], outputModalities: ["text"], cost: {} }));
    return [...known, ...added].map(model => { const setting = byName.get(`${provider}/${model.id}`); return setting ? adjusted(model, setting) : model; });
  } });
}

const adjustedCatalogs = new WeakMap<ModelCatalog, { readonly settings: readonly ModelSetting[]; readonly catalog: ModelCatalog }>();
export function withModelSettings(catalog: ModelCatalog, env: NodeJS.ProcessEnv): ModelCatalog {
  const settings = modelSettings(env);
  if (!settings.length) return catalog;
  const known = adjustedCatalogs.get(catalog);
  if (known?.settings === settings) return known.catalog;
  const next = adjustedCatalog(catalog, settings);
  adjustedCatalogs.set(catalog, { settings, catalog: next });
  return next;
}

export function requestSettings(model: string, env: NodeJS.ProcessEnv): Readonly<Record<string, unknown>> {
  const setting = modelSetting(model, env), params = Object.entries(setting?.params ?? {});
  const allowed = params.length && managedPolicy(env).maxEffort !== undefined ? params.filter(([key]) => !REASONING.test(key)) : params;
  return { ...Object.fromEntries(allowed), ...(setting?.temperature === undefined ? {} : { temperature: setting.temperature }), ...(setting?.sendAs ? { model: setting.sendAs } : {}) };
}

export const sentModel = (provider: string, model: string, env: NodeJS.ProcessEnv): string => modelSetting(`${provider}/${model}`, env)?.sendAs ?? model;
