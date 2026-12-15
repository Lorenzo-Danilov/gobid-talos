import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";

import { systemPluginSecret } from "./secret-backend.js";
import { recordOrEmpty } from "../core/values.js";

export function pluginSecretEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (env["TALOS_PLUGIN_SECRET_STORE"] || env["TALOS_PLUGIN_SECRET_HELPER"] || env["TALOS_NO_GLOBAL_CONFIG"] === "1") return env;
  const policy = readConfigObject(join(env["TALOS_PLUGIN_SECRET_POLICY_DIR"] ?? talosConfigDir(env), "plugin-secret-storage.json"))["backend"];
  return policy === "system" || policy === "file" ? { ...env, TALOS_PLUGIN_SECRET_STORE: policy } : env;
}
export function pluginSecretBackend(env: NodeJS.ProcessEnv): "file" | "system" | "helper" { const resolved = pluginSecretEnvironment(env); return resolved["TALOS_PLUGIN_SECRET_HELPER"] ? "helper" : resolved["TALOS_PLUGIN_SECRET_STORE"] === "system" ? "system" : "file"; }
export const pluginSecretsPath = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "plugin-secrets.json");
export function readPluginSecrets(env: NodeJS.ProcessEnv, name: string): Record<string, string> {
  env = pluginSecretEnvironment(env);
  const legacy = Object.fromEntries(Object.entries(recordOrEmpty(readConfigObject(pluginSecretsPath(env))[name])).filter((row): row is [string, string] => typeof row[1] === "string"));
  return env["TALOS_PLUGIN_SECRET_STORE"] === "system" || env["TALOS_PLUGIN_SECRET_HELPER"] ? { ...legacy, ...systemPluginSecret(env, name, "read") } : legacy;
}
export function savePluginSecrets(env: NodeJS.ProcessEnv, name: string, values: Record<string, string> | null): void {
  env = pluginSecretEnvironment(env);
  const path = pluginSecretsPath(env); mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (env["TALOS_PLUGIN_SECRET_STORE"] === "system" || env["TALOS_PLUGIN_SECRET_HELPER"]) {
    systemPluginSecret(env, name, values === null ? "delete" : "write", values ?? undefined);
    updateConfigObject(path, current => { const next = { ...current }; delete next[name]; return next; });
    return;
  }
  updateConfigObject(path, current => { const next = { ...current }; if (values === null) delete next[name]; else next[name] = values; return next; });
  if (process.platform !== "win32") chmodSync(path, 0o600);
}

export function configurePluginSecretBackend(env: NodeJS.ProcessEnv, backend: "file" | "system"): void {
  if (env["TALOS_PLUGIN_SECRET_STORE"] || env["TALOS_PLUGIN_SECRET_HELPER"] || env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Backend gestito dall’ambiente; modifica le variabili TALOS_PLUGIN_SECRET_* prima di cambiarlo dal pannello");
  const root = talosConfigDir(env), policy = join(root, "plugin-secret-storage.json"), directories = [root];
  const scan = (path: string, depth: number) => { if (!existsSync(path)) return; if (depth > 4 || directories.length > 200) throw new Error("Troppi archivi di scope per la migrazione"); for (const entry of readdirSync(path, { withFileTypes: true })) if (entry.isDirectory() && !entry.isSymbolicLink()) { const child = join(path, entry.name); if (existsSync(join(child, "plugin-secrets.json"))) directories.push(child); scan(child, depth + 1); } };
  scan(join(root, "scope-secrets"), 0);
  const names = Object.keys(recordOrEmpty(readConfigObject(join(root, "plugins.json"))["plugins"]));
  const plans = directories.flatMap(directory => {
    const sourceEnv = { ...env, TALOS_CONFIG_DIR: directory, TALOS_PLUGIN_SECRET_POLICY_DIR: root }, legacy = readConfigObject(pluginSecretsPath(sourceEnv));
    return [...new Set([...names, ...Object.keys(legacy)])].flatMap(name => { const values = readPluginSecrets(sourceEnv, name); return Object.keys(values).length ? [{ directory, name, values }] : []; });
  });
  if (backend === "system" && !plans.length) {
    const probe = "talos-vault-probe-" + randomUUID(); systemPluginSecret({ ...env, TALOS_PLUGIN_SECRET_STORE: "system" }, probe, "write", { probe: "backend-validation" }); systemPluginSecret({ ...env, TALOS_PLUGIN_SECRET_STORE: "system" }, probe, "delete");
  }
  for (const plan of plans) {
    const target = { ...env, TALOS_CONFIG_DIR: plan.directory, TALOS_PLUGIN_SECRET_STORE: backend };
    if (backend === "system") systemPluginSecret(target, plan.name, "write", plan.values); else savePluginSecrets(target, plan.name, plan.values);
  }
  updateConfigObject(policy, () => ({ backend }));
  if (backend === "system") for (const directory of directories) { const path = join(directory, "plugin-secrets.json"); if (existsSync(path)) updateConfigObject(path, () => ({})); }
}
