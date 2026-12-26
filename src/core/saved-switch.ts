import { readConfigObject } from "./config-storage.js";
import { globalConfigPath } from "./global-config-file.js";

export interface SavedSwitch { readonly variable: string; readonly field: string }

export function envSwitch(value: string | undefined): boolean | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return undefined;
  if (["1", "true", "on", "yes"].includes(normalized)) return true;
  if (["0", "false", "off", "no"].includes(normalized)) return false;
  return undefined;
}

export function switchForced(env: NodeJS.ProcessEnv, setting: SavedSwitch): boolean {
  return envSwitch(env[setting.variable]) !== undefined;
}

export function switchEnabled(env: NodeJS.ProcessEnv, setting: SavedSwitch): boolean {
  const forced = envSwitch(env[setting.variable]), path = globalConfigPath(env);
  if (forced !== undefined) return forced;
  try { return path !== null && readConfigObject(path)[setting.field] === true; } catch { return false; }
}

export const KEEP_AWAKE: SavedSwitch = { variable: "TALOS_KEEP_AWAKE", field: "keepAwake" };
export const CACHE_WARM: SavedSwitch = { variable: "TALOS_CACHE_WARM", field: "cacheWarm" };
export const STRICT_TOOLS: SavedSwitch = { variable: "TALOS_STRICT_TOOLS", field: "strictTools" };
export const VIM_KEYS: SavedSwitch = { variable: "TALOS_VIM", field: "vimKeys" };
