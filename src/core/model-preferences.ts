import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { talosConfigDir } from "./env-paths.js";

export interface ModelPreferences {
  readonly favorites: readonly string[];
  readonly recent: readonly string[];
}

export const RECENT_MODEL_LIMIT = 5;

export const EMPTY_MODEL_PREFERENCES: ModelPreferences = { favorites: [], recent: [] };

function preferencesPath(env: NodeJS.ProcessEnv): string | null {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") return null;
  return join(talosConfigDir(env), "model-preferences.json");
}

function modelNames(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0))];
}

export function loadModelPreferences(env: NodeJS.ProcessEnv): ModelPreferences {
  const path = preferencesPath(env);
  if (!path) return EMPTY_MODEL_PREFERENCES;
  try {
    const stored = readConfigObject(path);
    return { favorites: modelNames(stored["favorites"]), recent: modelNames(stored["recent"]).slice(0, RECENT_MODEL_LIMIT) };
  } catch {
    return EMPTY_MODEL_PREFERENCES;
  }
}

export function saveModelPreferences(env: NodeJS.ProcessEnv, preferences: ModelPreferences): boolean {
  const path = preferencesPath(env);
  if (!path) return false;
  try {
    mkdirSync(dirname(path), { recursive: true });
    updateConfigObject(path, () => ({ favorites: [...preferences.favorites], recent: [...preferences.recent] }));
    return true;
  } catch {
    return false;
  }
}

export function withFavoriteToggled(preferences: ModelPreferences, model: string): ModelPreferences {
  const favorites = preferences.favorites.includes(model)
    ? preferences.favorites.filter(item => item !== model)
    : [...preferences.favorites, model];
  return { ...preferences, favorites };
}

export function withRecentModel(preferences: ModelPreferences, model: string): ModelPreferences {
  return { ...preferences, recent: [model, ...preferences.recent.filter(item => item !== model)].slice(0, RECENT_MODEL_LIMIT) };
}
