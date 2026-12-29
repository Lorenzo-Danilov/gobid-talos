import { readConfigObject } from "../core/config-storage.js";
import { BUILTIN_THEMES, defaultThemeName, findTheme, loadThemes, type ThemeMode, type ThemeSpec } from "./theme.js";
import { globalConfigPath } from "../core/global-config-file.js";
import { isRecord } from "../core/values.js";

export const AUTOMATIC_THEMES = { light: "danilov-white", dark: "danilov-dark" } as const;

export function automaticThemeName(mode: ThemeMode | null, env: NodeJS.ProcessEnv, themes: readonly ThemeSpec[], chosen: { readonly themeLight?: unknown; readonly themeDark?: unknown }): string {
  const fallback = defaultThemeName(env), wanted = mode ?? findTheme(BUILTIN_THEMES, fallback)?.mode ?? "dark";
  const name = wanted === "light" ? chosen.themeLight : chosen.themeDark;
  return typeof name === "string" && findTheme(themes, name) ? findTheme(themes, name)!.name : mode ? AUTOMATIC_THEMES[mode] : fallback;
}

export function startupThemeSpec(env: NodeJS.ProcessEnv, cwd: string, mode: ThemeMode | null = null): ThemeSpec {
  const path = globalConfigPath(env), config = path ? readConfigObject(path) : {}, ui = isRecord(config["ui"]) ? config["ui"] : {};
  const saved = ui["theme"], themes = env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? BUILTIN_THEMES : loadThemes(cwd, env, false).themes;
  const automatic = automaticThemeName(mode, env, themes, { themeLight: ui["themeLight"], themeDark: ui["themeDark"] });
  return (typeof saved === "string" ? findTheme(themes, saved) : undefined) ?? findTheme(themes, automatic) ?? BUILTIN_THEMES[0]!;
}
