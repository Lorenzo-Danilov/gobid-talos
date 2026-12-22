import { readConfigObject } from "../core/config-storage.js";
import { globalSettingsPath } from "../core/settings.js";
import { BUILTIN_THEMES, defaultThemeName, findTheme, loadThemes, type ThemeMode, type ThemeSpec } from "./theme.js";

export function startupThemeSpec(env: NodeJS.ProcessEnv, cwd: string, mode: ThemeMode | null = null): ThemeSpec {
  const path = globalSettingsPath(env), config = path ? readConfigObject(path) : {};
  const saved = (config["ui"] as { theme?: unknown } | undefined)?.theme;
  const automatic = mode === "light" ? "gobidgroup-white" : mode === "dark" ? "gobidgroup-dark" : defaultThemeName(env);
  const themes = env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? BUILTIN_THEMES : loadThemes(cwd, env, false).themes;
  return (typeof saved === "string" ? findTheme(themes, saved) : undefined) ?? findTheme(BUILTIN_THEMES, automatic) ?? BUILTIN_THEMES[0]!;
}
