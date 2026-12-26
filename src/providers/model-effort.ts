import { modelCapabilities } from "./models-dev.js";
import { modelSetting } from "./model-settings.js";
import { catalogProvider, type CatalogModel } from "./model-catalog.js";

export const EFFORT_LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export const DECLARED_EFFORT_PROVIDERS: readonly string[] = ["moonshotai", "groq", "cerebras", "google-vertex"];
export type ModelEffort = "" | typeof EFFORT_LEVELS[number];

export function cappedLevel<T extends ModelEffort | undefined>(effort: T, cap: Exclude<ModelEffort, ""> | undefined): T | Exclude<ModelEffort, ""> {
  return cap && effort && EFFORT_LEVELS.indexOf(effort as Exclude<ModelEffort, "">) > EFFORT_LEVELS.indexOf(cap) ? cap : effort;
}

export function modelEfforts(fullModel: string, metadata: CatalogModel | undefined = modelCapabilities(fullModel)): readonly ModelEffort[] {
  const slash = fullModel.indexOf("/"), provider = catalogProvider(fullModel.slice(0, slash));
  const id = fullModel.slice(slash + 1);
  const own = modelSetting(fullModel)?.efforts;
  if (own) return ["", ...EFFORT_LEVELS.filter(level => own.includes(level))];
  if (slash < 0 || !["anthropic", "openai", "google", "openrouter", "togetherai"].includes(provider) && !DECLARED_EFFORT_PROVIDERS.includes(fullModel.slice(0, slash))) return [""];
  if (metadata?.reasoning === false) return [""];
  if (metadata?.reasoningOptions !== undefined) {
    const declared = metadata.reasoningOptions.flatMap(o => o.type === "effort" ? o.values : []);
    return ["", ...EFFORT_LEVELS.filter(e => declared.includes(e) &&
      (provider !== "anthropic" || !["none", "minimal"].includes(e)) &&
      (provider !== "google" || ["minimal", "low", "medium", "high"].includes(e)))];
  }
  if (provider === "anthropic") {
    if (/claude-(?:fable|opus|sonnet)-5|claude-haiku-5-5/.test(id)) return ["", "low", "medium", "high", "xhigh", "max"];
    if (/claude-opus-4-[678]/.test(id)) return ["", "low", "medium", "high", "max"];
    if (/claude-sonnet-4-6/.test(id)) return ["", "low", "medium", "high"];
  }
  if (provider === "openai") {
    if (/gpt-6/.test(id)) return ["", "low", "medium", "high", "xhigh", "max"];
    if (/gpt-5\.[456]/.test(id)) return ["", "low", "medium", "high", "xhigh"];
    if (/gpt-5|^o[134](?:-|$)/.test(id)) return ["", "low", "medium", "high"];
  }
  if (provider === "google" && /gemini-3/.test(id)) return ["", "low", "high"];
  return [""];
}

export function supportedModelEffort(fullModel: string, effort: string | undefined): ModelEffort {
  return modelEfforts(fullModel).find(e => e === effort) ?? "";
}
