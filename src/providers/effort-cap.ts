import type { CompletionRequest, Provider } from "../core/types.js";
import { modelSetting } from "./model-settings.js";
import { cappedLevel, EFFORT_LEVELS, modelEfforts, type ModelEffort } from "./model-effort.js";

type Level = Exclude<ModelEffort, "">;
const HIGHEST_USUAL_DEFAULT: Level = "high";
const rank = (level: Level): number => EFFORT_LEVELS.indexOf(level);

export function effortWithin(model: string, requested: string | undefined, cap: Level | undefined): string | undefined {
  const asked = EFFORT_LEVELS.find(level => level === requested?.trim().toLowerCase());
  if (!cap || asked && rank(asked) <= rank(cap) || !asked && rank(cap) >= rank(HIGHEST_USUAL_DEFAULT)) return requested;
  const levels = modelEfforts(model).filter((level): level is Level => level !== "");
  const lowest = modelSetting(model)?.efforts ? undefined : levels[0];
  return levels.filter(level => rank(level) <= rank(cap)).at(-1) ?? lowest ?? cap;
}

export function withEffortCap(provider: Provider, cap: () => Level | undefined): Provider {
  const complete = (request: CompletionRequest) => {
    const effort = effortWithin(`${provider.id}/${request.model.replace(`${provider.id}/`, "")}`, request.effort, cap());
    return provider.complete(effort === request.effort ? request : { ...request, effort: effort as CompletionRequest["effort"] });
  };
  return new Proxy(provider, { get(target, key) {
    if (key === "complete") return complete;
    const value: unknown = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}
