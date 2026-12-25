import { readConfigObject } from "../core/config-storage.js";
import { BUILTIN_THEMES, defaultThemeName, findTheme, loadThemes, type ThemeMode, type ThemeSpec } from "./theme.js";
import { globalConfigPath } from "../core/global-config-file.js";

export function startupThemeSpec(env: NodeJS.ProcessEnv, cwd: string, mode: ThemeMode | null = null): ThemeSpec {
  const path = globalConfigPath(env), config = path ? readConfigObject(path) : {};
  const saved = (config["ui"] as { theme?: unknown } | undefined)?.theme;
  const automatic = mode === "light" ? "gobidgroup-white" : mode === "dark" ? "gobidgroup-dark" : defaultThemeName(env);
  const themes = env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? BUILTIN_THEMES : loadThemes(cwd, env, false).themes;
  return (typeof saved === "string" ? findTheme(themes, saved) : undefined) ?? findTheme(BUILTIN_THEMES, automatic) ?? BUILTIN_THEMES[0]!;
}
