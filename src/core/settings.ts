import type { UiPreferences } from "./ui-preferences.js";
import { updateConfigObject } from "./config-storage.js";
import type { FusionConfig } from "./fusion.js";
import { userGuideSettings, type UserGuideConfig } from "./user-guide.js";
import { isRecord } from "./values.js";
import { globalConfigPath } from "./global-config-file.js";


export interface PersistableProvider {
  readonly apiKey?: string;
  readonly baseUrl?: string;
}

export interface PersistableSettings {
  readonly fusion?: FusionConfig | null;
  readonly userGuide?: UserGuideConfig;
  readonly model?: string;
  readonly ui?: { readonly theme?: string; readonly verbosity?: "low" | "medium" | "high"; readonly reducedMotion?: "system" | "on" | "off"; readonly screenReader?: boolean; readonly maxWidth?: number } & UiPreferences;
  readonly effort?: string;
  readonly fast?: boolean;
  readonly advisorModel?: string;
  readonly fallbackModel?: string;
  readonly titleModel?: string;
  readonly hiddenModels?: readonly string[];
  readonly sendKey?: string;
  readonly permMode?: string;
  readonly bypassLevel?: string;
  readonly vibeMode?: string;
  readonly keepAwake?: boolean;
  readonly vimKeys?: boolean;
  readonly cacheWarm?: boolean;
  readonly autoCompact?: boolean;
  readonly autoCompactTokens?: number;
  readonly contextWindow?: number;
  readonly notifications?: { readonly enabled?: boolean; readonly sound?: boolean; readonly style?: "talos" | "system"; readonly method?: "auto" | "desktop" | "osc9" | "osc99" | "osc777" };
  readonly providers?: Readonly<Record<string, PersistableProvider>>;
}

function mergeProviders(
  current: unknown,
  patch: Readonly<Record<string, PersistableProvider>>,
): Record<string, PersistableProvider> {
  const base: Record<string, PersistableProvider> = {};
  if (isRecord(current)) {
    for (const [id, value] of Object.entries(current)) {
      if (isRecord(value)) {
        const cred: PersistableProvider = {};
        if (typeof value["apiKey"] === "string") (cred as { apiKey?: string }).apiKey = value["apiKey"];
        if (typeof value["baseUrl"] === "string") (cred as { baseUrl?: string }).baseUrl = value["baseUrl"];
        if (cred.apiKey !== undefined || cred.baseUrl !== undefined) base[id] = cred;
      }
    }
  }
  for (const [id, cred] of Object.entries(patch)) {
    const next: { apiKey?: string; baseUrl?: string } = { ...base[id] };
    if (cred.apiKey !== undefined) {
      if (cred.apiKey.trim()) next.apiKey = cred.apiKey.trim();
      else delete next.apiKey;
    }
    if (cred.baseUrl !== undefined) {
      if (cred.baseUrl.trim()) next.baseUrl = cred.baseUrl.trim();
      else delete next.baseUrl;
    }
    if (next.apiKey === undefined && next.baseUrl === undefined) delete base[id];
    else base[id] = next;
  }
  return base;
}

function mergeSettings(current: Record<string, unknown>, patch: PersistableSettings): Record<string, unknown> {
  const next: Record<string, unknown> = { ...current };
  if (patch.fusion !== undefined) next["fusion"] = patch.fusion;
  if (patch.userGuide !== undefined) next["user-guide"] = userGuideSettings(patch.userGuide);
  if (patch.model !== undefined) next["model"] = patch.model;
  if (patch.effort !== undefined) next["effort"] = patch.effort;
  if (patch.fast !== undefined) next["fast"] = patch.fast;
  if (patch.advisorModel !== undefined) {
    if (patch.advisorModel.trim()) next["advisorModel"] = patch.advisorModel.trim();
    else delete next["advisorModel"];
  }
  if (patch.fallbackModel !== undefined) {
    if (patch.fallbackModel.trim()) next["fallbackModel"] = patch.fallbackModel.trim();
    else delete next["fallbackModel"];
  }
  if (patch.titleModel !== undefined) {
    if (patch.titleModel) next["titleModel"] = patch.titleModel;
    else delete next["titleModel"];
  }
  if (patch.hiddenModels !== undefined) {
    if (patch.hiddenModels.length) next["hiddenModels"] = [...patch.hiddenModels];
    else delete next["hiddenModels"];
  }
  if (patch.sendKey !== undefined) next["sendKey"] = patch.sendKey;
  if (patch.permMode !== undefined) next["permMode"] = patch.permMode;
  if (patch.bypassLevel !== undefined) next["bypassLevel"] = patch.bypassLevel;
  if (patch.vibeMode !== undefined) next["vibeMode"] = patch.vibeMode;
  if (patch.keepAwake !== undefined) next["keepAwake"] = patch.keepAwake;
  if (patch.vimKeys !== undefined) next["vimKeys"] = patch.vimKeys;
  if (patch.cacheWarm !== undefined) next["cacheWarm"] = patch.cacheWarm;
  if (patch.autoCompact !== undefined) {
    next["compaction"] = { ...(isRecord(current["compaction"]) ? current["compaction"] : {}), enabled: patch.autoCompact };
    delete next["autoCompact"];
  }
  if (patch.autoCompactTokens !== undefined) {
    const block: Record<string, unknown> = { ...(isRecord(next["compaction"]) ? next["compaction"] : {}) };
    if (patch.autoCompactTokens > 0) block["autoCompactTokens"] = Math.floor(patch.autoCompactTokens);
    else delete block["autoCompactTokens"];
    next["compaction"] = block;
  }
  if (patch.contextWindow !== undefined) {
    if (patch.contextWindow > 0) next["contextWindow"] = Math.floor(patch.contextWindow);
    else delete next["contextWindow"];
  }
  if (patch.notifications) {
    next["notifications"] = { ...(isRecord(current["notifications"]) ? current["notifications"] : {}), ...patch.notifications };
  }
  if (patch.ui) {
    const baseUi = current["ui"] && typeof current["ui"] === "object" && !Array.isArray(current["ui"])
      ? (current["ui"] as Record<string, unknown>)
      : {};
    next["ui"] = { ...baseUi, ...patch.ui };
  }
  if (patch.providers) {
    const merged = mergeProviders(current["providers"], patch.providers);
    if (Object.keys(merged).length > 0) next["providers"] = merged;
    else delete next["providers"];
  }
  return next;
}

export function saveGlobalSettings(env: NodeJS.ProcessEnv, patch: PersistableSettings): boolean {
  const path = globalConfigPath(env);
  if (!path) return false;
  try {
    updateConfigObject(path, (current) => mergeSettings(current, patch));
    return true;
  } catch {
    return false;
  }
}
