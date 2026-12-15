import { rememberPluginScopeFiles } from "./version-pins.js";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { pluginName } from "./paths.js";
import { normalizePluginOptions } from "./options.js";
import { readPluginSecrets, savePluginSecrets } from "./secrets.js";
import { recordOrEmpty } from "../core/values.js";
export type PluginScope = "user" | "project" | "local";
export function pluginScopeView(env: NodeJS.ProcessEnv, scope: PluginScope): NodeJS.ProcessEnv {
  if (!["user", "project", "local"].includes(scope)) throw new Error("Scope plugin non valido");
  return { ...env, TALOS_PLUGIN_SCOPE_VIEW: scope };
}
export function pluginScopeEnvironment(env: NodeJS.ProcessEnv, cwd: string, trusted: boolean): NodeJS.ProcessEnv {
  return { ...env, TALOS_PLUGIN_PROJECT: resolve(cwd), TALOS_PLUGIN_PROJECT_TRUSTED: trusted ? "1" : "0" };
}
function projectKey(env: NodeJS.ProcessEnv): string { return createHash("sha256").update(resolve(env["TALOS_PLUGIN_PROJECT"] ?? ".")).digest("hex").slice(0, 24); }
function scopeFile(env: NodeJS.ProcessEnv, scope: "project" | "local"): string {
  if (!env["TALOS_PLUGIN_PROJECT"] || env["TALOS_PLUGIN_PROJECT_TRUSTED"] !== "1") throw new Error("Scope plugin del progetto non fidato");
  return scope === "project" ? join(env["TALOS_PLUGIN_PROJECT"], ".talos/plugins.json") : join(talosConfigDir(env), "project-plugins", projectKey(env) + ".json");
}
export function pluginScopeFiles(env: NodeJS.ProcessEnv): { user: string; project: string; local: string } {
  return { user: join(talosConfigDir(env), "plugins.json"), project: scopeFile(env, "project"), local: scopeFile(env, "local") };
}
function secretEnv(env: NodeJS.ProcessEnv, scope: string): NodeJS.ProcessEnv { return { ...env, TALOS_CONFIG_DIR: join(talosConfigDir(env), "scope-secrets", projectKey(env), scope), TALOS_PLUGIN_SECRET_POLICY_DIR: talosConfigDir(env) }; }
export function scopedPluginRecords(env: NodeJS.ProcessEnv): Record<string, unknown> {
  if (env["TALOS_PLUGIN_PROJECT_TRUSTED"] !== "1" || env["TALOS_PLUGIN_SCOPE_VIEW"] === "user") return {};
  const result: Record<string, unknown> = {};
  for (const scope of env["TALOS_PLUGIN_SCOPE_VIEW"] === "project" ? ["project"] as const : ["project", "local"] as const) for (const [name, raw] of Object.entries(recordOrEmpty(readConfigObject(scopeFile(env, scope))["plugins"]))) {
    pluginName(name); const row = recordOrEmpty(raw);
    let secrets: Record<string, string> = {}, error: string | undefined; try { secrets = readPluginSecrets(secretEnv(env, scope), name); } catch { error = "Archivio segreti dello scope non disponibile"; }
    const options = { ...recordOrEmpty(recordOrEmpty(result[name])["options"]), ...recordOrEmpty(row["options"]), ...secrets };
    result[name] = { ...recordOrEmpty(result[name]), ...(typeof row["enabled"] === "boolean" ? { enabled: row["enabled"] } : {}), ...Object.fromEntries(["pinnedDigest", "pinnedVersion", "versionSource", "installedAt", "updatedAt"].filter(key => row[key] !== undefined).map(key => [key, row[key]])), options, scope, ...(error ? { error } : {}) };
  }
  return result;
}
export function updatePluginScope(env: NodeJS.ProcessEnv, name: string, scope: "project" | "local", patch: { enabled?: boolean; options?: Record<string, unknown>; pinnedDigest?: string; pinnedVersion?: string; versionSource?: string }, fields: Record<string, unknown>): void {
  pluginName(name); const target = scopeFile(env, scope), existing = recordOrEmpty(recordOrEmpty(readConfigObject(target)["plugins"])[name]);
  if (patch.pinnedDigest !== undefined && (!/^[a-f0-9]{64}$/.test(patch.pinnedDigest) || !patch.pinnedVersion)) throw new Error("Versione plugin pinnata non valida");
  if (patch.pinnedDigest) rememberPluginScopeFiles(env, [target]);
  const pin = patch.pinnedDigest ? { pinnedDigest: patch.pinnedDigest, pinnedVersion: patch.pinnedVersion, ...(patch.versionSource ? { versionSource: patch.versionSource } : {}) } : {};
  const options = patch.options ? normalizePluginOptions(fields, { ...recordOrEmpty(existing["options"]), ...patch.options }, false) : undefined;
  if (options) {
    const secrets = { ...readPluginSecrets(secretEnv(env, scope), name) };
    for (const [key, raw] of Object.entries(fields)) if (recordOrEmpty(raw)["sensitive"] === true && Object.hasOwn(options, key)) { secrets[key] = options[key]!; delete options[key]; }
    if (Object.keys(secrets).length) savePluginSecrets(secretEnv(env, scope), name, secrets);
  }
  updateConfigObject(target, current => ({ ...current, plugins: { ...recordOrEmpty(current["plugins"]), [name]: { ...recordOrEmpty(recordOrEmpty(current["plugins"])[name]), ...pin, ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}), ...(options ? { options } : {}) } } }));
}
export function clearPluginScope(env: NodeJS.ProcessEnv, name: string, scope: "project" | "local"): void {
  pluginName(name); updateConfigObject(scopeFile(env, scope), current => { const plugins = { ...recordOrEmpty(current["plugins"]) }; delete plugins[name]; return { ...current, plugins }; }); savePluginSecrets(secretEnv(env, scope), name, null);
}

export function rememberPluginProject(env: NodeJS.ProcessEnv): void { if (env["TALOS_PLUGIN_PROJECT_TRUSTED"] === "1") rememberPluginScopeFiles(env, [scopeFile(env, "project"), scopeFile(env, "local")]); }
