import { permissionGlob } from "./permission-glob.js";
import { userSettings } from "./user-settings.js";

export function hiddenModelRules(env: NodeJS.ProcessEnv): readonly string[] {
  const saved = userSettings(env)["hiddenModels"];
  return Array.isArray(saved) ? [...new Set(saved.flatMap(item => typeof item === "string" && item.trim() ? [item.trim()] : []))] : [];
}

const covers = (rule: string, model: string): boolean => rule === model || !rule.includes("/") && model.startsWith(rule + "/") || rule.includes("*") && permissionGlob(rule, model);

export function modelVisibility(env: NodeJS.ProcessEnv | undefined, keep: readonly string[] = []): (model: string) => boolean {
  const rules = env ? hiddenModelRules(env) : [];
  return model => keep.includes(model) || !rules.some(rule => covers(rule, model));
}

export function withModelHidden(rules: readonly string[], rule: string): readonly string[] {
  return rules.includes(rule) ? rules : [...rules, rule];
}
