import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { updateConfigObject } from "./config-storage.js";

export type UpdatePolicy = "disable" | "notify" | "auto";
export type InstallMethod = "git" | "package" | "native" | "unknown";
export type PolicySource = "default" | "user" | "project" | "environment";

export const UPDATE_POLICIES: readonly UpdatePolicy[] = ["disable", "notify", "auto"];
const DISABLING_VARIABLES = ["TALOS_DISABLE_AUTOUPDATE", "TALOS_IGNORE_UPDATES", "TALOS_NO_UPDATE_CHECK"];
const TRUE_VALUE = /^(1|true|yes|on)$/i;

function readObject(file: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export function policyFromConfig(config: Record<string, unknown> | null): UpdatePolicy | undefined {
  if (!config) return undefined;
  const update = config["update"];
  if (typeof update === "string" && (UPDATE_POLICIES as readonly string[]).includes(update)) return update as UpdatePolicy;
  const legacy = config["autoupdate"];
  if (legacy === false) return "disable";
  if (legacy === true) return "auto";
  if (legacy === "notify") return "notify";
  if (config["ignoreUpdates"] === true) return "disable";
  return undefined;
}

function globalConfigFile(env: NodeJS.ProcessEnv): string | null {
  return env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? null : join(talosConfigDir(env), "config.json");
}

function projectConfigFiles(env: NodeJS.ProcessEnv, cwd: string): readonly string[] {
  const explicit = env["TALOS_CONFIG"]?.trim();
  return [join(cwd, "talos.config.json"), join(cwd, ".talos", "config.json"),
    ...(explicit ? [isAbsolute(explicit) ? explicit : resolve(cwd, explicit)] : [])];
}

export function disabledByEnvironment(env: NodeJS.ProcessEnv): boolean {
  return DISABLING_VARIABLES.some(name => TRUE_VALUE.test(env[name]?.trim() ?? ""));
}

export function updatePolicyState(env: NodeJS.ProcessEnv, cwds: readonly string[]): { policy: UpdatePolicy; source: PolicySource } {
  if (disabledByEnvironment(env)) return { policy: "disable", source: "environment" };
  if (cwds.some(cwd => projectConfigFiles(env, cwd).some(file => policyFromConfig(readObject(file)) === "disable"))) {
    return { policy: "disable", source: "project" };
  }
  const global = globalConfigFile(env);
  const configured = global ? policyFromConfig(readObject(global)) : undefined;
  return configured ? { policy: configured, source: "user" } : { policy: "notify", source: "default" };
}

export function updatePolicy(env: NodeJS.ProcessEnv, cwds: readonly string[]): UpdatePolicy {
  return updatePolicyState(env, cwds).policy;
}

export function saveUpdatePolicy(env: NodeJS.ProcessEnv, policy: UpdatePolicy): string {
  if (!UPDATE_POLICIES.includes(policy)) throw new Error("Politica di aggiornamento non valida");
  const file = globalConfigFile(env);
  if (!file) throw new Error("Configurazione globale disattivata: politica di aggiornamento non salvata");
  updateConfigObject(file, current => {
    const { ignoreUpdates: _ignore, autoupdate: _legacy, ...rest } = current;
    return { ...rest, update: policy };
  });
  return file;
}

export function detectInstallMethod(root: string, native: boolean): InstallMethod {
  if (native) return "native";
  if (existsSync(join(root, ".git"))) return "git";
  const pkg = readObject(join(root, "package.json"));
  if (pkg?.["name"] === "@gobidgroup/talos" && root.split(/[\\/]/).includes("node_modules")) return "package";
  return "unknown";
}

export function effectivePolicy(policy: UpdatePolicy, method: InstallMethod): UpdatePolicy {
  if (policy === "disable" || method === "native") return "disable";
  return policy === "auto" && method !== "package" ? "notify" : policy;
}
