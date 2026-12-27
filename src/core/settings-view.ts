import { registryRules } from "./registry-policy.js";
import { existsSync } from "node:fs";
import { managedPolicyFiles } from "./managed-policy.js";
import { join } from "node:path";
import type { PiConfig } from "./config.js";
import { talosConfigDir } from "./env-paths.js";
import { readConfigObject } from "./config-storage.js";
import { flowPermissionRules, normalizePermissionRules, sessionPermissionRules } from "./permission-rules.js";

export type SettingsSource = "user" | "project" | "local" | "flag" | "policy";
export type PlainSettings = Readonly<Record<string, unknown>>;
export type SettingsSources = Readonly<Partial<Record<SettingsSource, PlainSettings>>>;

export function mergePlainSettings(base: PlainSettings, patch: object): PlainSettings {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    result[key] = value && typeof value === "object" && !Array.isArray(value)
      ? mergePlainSettings(result[key] && typeof result[key] === "object" && !Array.isArray(result[key]) ? result[key] as PlainSettings : {}, value)
      : structuredClone(value);
  }
  return result;
}

export function readPlainSettings(config: PiConfig, input: Record<string, unknown>, options: {
  env: NodeJS.ProcessEnv; trusted: boolean; session?: object;
}): PlainSettings {
  const source = input.source;
  if (Object.keys(input).some(key => key !== "source") || source !== undefined && !["user", "project", "local", "flag", "policy"].includes(String(source))) throw new Error("Sorgente settings.read non valida");
  const paths: readonly (readonly [SettingsSource, string])[] = [
    ...(options.env["TALOS_NO_GLOBAL_CONFIG"] !== "1" ? [["user", join(talosConfigDir(options.env), "permissions.json")] as const] : []),
    ...(options.trusted ? [["project", join(config.cwd, ".talos/permissions.json")], ["local", join(config.cwd, ".talos/permissions.local.json")]] as const : []),
    ...managedPolicyFiles(options.env).map(path => ["policy", path] as const),
  ];
  const permissions = { allow: [] as string[], ask: [] as string[], deny: [] as string[] };
  for (const [kind, path] of paths) {
    if (source !== undefined && source !== kind || !existsSync(path)) continue;
    const raw = readConfigObject(path), rules = normalizePermissionRules(raw["permissions"] ?? raw);
    for (const key of ["allow", "ask", "deny"] as const) permissions[key].push(...rules[key]);
  }
  const registry = source === undefined || source === "policy" ? registryRules(options.env, normalizePermissionRules) : undefined;
  if (registry) for (const key of ["allow", "ask", "deny"] as const) permissions[key].push(...registry[key]);
  if (source === undefined || source === "policy") for (const { rules } of flowPermissionRules(options.env)) for (const key of ["allow", "ask", "deny"] as const) permissions[key].push(...rules[key]);
  if (source === undefined && options.session) {
    const rules = sessionPermissionRules(options.session);
    for (const key of ["allow", "ask", "deny"] as const) permissions[key].push(...rules[key]);
  }
  const settings = source === undefined ? mergePlainSettings({}, {
    model: config.model, fusion: config.fusion, maxTokens: config.maxTokens, sessionDir: config.sessionDir,
    contextFiles: config.contextFiles, ui: config.ui, compaction: config.compaction, contextWindow: config.contextWindow,
    effort: config.effort, fast: config.fast, permMode: config.permMode, statusLine: config.statusLine, vibeMode: config.vibeMode,
  }) : structuredClone(config.settingsSources?.[source as SettingsSource] ?? {});
  return { ...settings, permissions };
}
