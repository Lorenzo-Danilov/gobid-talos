import { execFileSync } from "node:child_process";
import { detectLanguage, type Language } from "./locales.js";

interface SystemLanguageOptions {
  readonly platform?: NodeJS.Platform;
  readonly readNative?: () => readonly string[];
  readonly intlLocale?: () => string;
}

function nativeLanguages(platform: NodeJS.Platform): readonly string[] {
  try {
    if (platform === "win32") {
      const script = "$override = Get-WinUILanguageOverride; if ($override) { $override.Name }; (Get-WinUserLanguageList).LanguageTag; (Get-UICulture).Name";
      return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
        { encoding: "utf8", timeout: 2000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim().split(/\s+/);
    }
    if (platform === "darwin") {
      return execFileSync("defaults", ["read", "-g", "AppleLanguages"],
        { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] }).match(/[a-z]{2,3}(?:-[A-Za-z0-9]+)*/g) ?? [];
    }
  } catch { }
  return [];
}

export function systemLanguage(env: NodeJS.ProcessEnv, options: SystemLanguageOptions = {}): Language {
  const explicit = env["LC_ALL"] || env["LC_MESSAGES"] || env["LANGUAGE"];
  if (explicit) return detectLanguage(explicit.split(":"));
  const platform = options.platform ?? process.platform;
  if (platform !== "win32" && platform !== "darwin" && env["LANG"]) return detectLanguage([env["LANG"]]);
  try {
    const native = (options.readNative ?? (() => nativeLanguages(platform)))().filter(value => value.trim());
    if (native.length) return detectLanguage(native);
  } catch { }
  if (env["LANG"]) return detectLanguage([env["LANG"]]);
  try { return detectLanguage([(options.intlLocale ?? (() => Intl.DateTimeFormat().resolvedOptions().locale))()]); }
  catch { return "en"; }
}
