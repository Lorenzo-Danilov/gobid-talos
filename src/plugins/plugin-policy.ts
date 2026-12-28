import { existsSync } from "node:fs";
import { companyPluginFolders, managedPolicy, managedPolicyFiles } from "../core/managed-policy.js";
import { delimiter, isAbsolute, resolve } from "node:path";
import { readConfigObject } from "../core/config-storage.js";
import type { ModTier } from "./mod-engine.js";
import { managedModTiers } from "./mod-policy.js";
import { recordOrEmpty } from "../core/values.js";
import { safeMode } from "../core/safe-mode.js";
import { registryPolicy } from "../core/registry-policy.js";
import { globalConfigPath } from "../core/global-config-file.js";

export interface PluginPolicy {
  readonly tiers: ReadonlyMap<string, ModTier>;
  readonly managed: boolean;
  readonly tierSources: ReadonlyMap<string, string>;
  readonly managedOnly: boolean;
  readonly safeMode: boolean;
  readonly companyPlugins: ReadonlySet<string>;
  readonly configs: ReadonlyMap<string, Readonly<Record<string, string>>>;
  readonly dirs: readonly string[];
}

const NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

const readPolicy = (path: string | null | undefined) => { try { return path && existsSync(path) ? readConfigObject(path) as Record<string, unknown> : {}; } catch { return {}; } };

function listedTiers(settings: Record<string, unknown>, into: Map<string, ModTier>, sources: Map<string, string>): void {
  for (const [key, tier] of [["prependPlugins", "prepend"], ["appendPlugins", "append"]] as const) {
    const names = settings[key];
    if (names === undefined) continue;
    if (!Array.isArray(names) || names.length > 128) throw new Error(key + " deve essere un elenco di nomi di plugin");
    for (const raw of names) {
      const name = typeof raw === "string" ? raw.split("@")[0]! : "";
      if (!NAME.test(name)) throw new Error("Nome di plugin non valido in " + key + ": " + String(raw));
      if (into.has(name) && into.get(name) !== tier) throw new Error("Plugin in prependPlugins e appendPlugins insieme: " + name);
      into.set(name, tier);
      if (String(raw).includes("@")) sources.set(name, String(raw));
    }
  }
}

function pluginConfigs(settings: Record<string, unknown>, into: Map<string, Record<string, string>>): void {
  for (const [name, raw] of Object.entries(recordOrEmpty(settings["pluginConfigs"]))) {
    const base = name.split("@")[0]!;
    if (!NAME.test(base)) continue;
    const options = Object.fromEntries(Object.entries(recordOrEmpty(recordOrEmpty(raw)["options"])).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value]] : typeof value === "number" || typeof value === "boolean" ? [[key, String(value)]] : Array.isArray(value) ? [[key, JSON.stringify(value)]] : []));
    into.set(base, { ...into.get(base), ...options });
  }
}

export function pluginPolicy(env: NodeJS.ProcessEnv, cwd = process.cwd()): PluginPolicy {
  const [managedPath, ...extraPaths] = managedPolicyFiles(env), extras = extraPaths.map(readPolicy);
  const registry = registryPolicy(env), strict = registry !== undefined && registry.state !== "ready";
  const managed = { ...readPolicy(managedPath), ...(registry?.state === "ready" ? registry.settings : {}) }, user = readPolicy(globalConfigPath(env));
  const hasManaged = registry !== undefined || Boolean(managedPath && existsSync(managedPath));
  const tiers = new Map<string, ModTier>(managedModTiers(env)), tierSources = new Map<string, string>();
  for (const settings of hasManaged ? [managed, ...extras] : [user]) listedTiers(settings, tiers, tierSources);
  const companyPlugins = new Set(hasManaged ? tiers.keys() : managedModTiers(env).keys());
  const configs = new Map<string, Record<string, string>>();
  pluginConfigs(user, configs);
  if (hasManaged) for (const settings of [...extras, managed]) pluginConfigs(settings, configs);
  const dirs = [env["CLAUDE_CODE_PLUGIN_DIRS"], env["TALOS_PLUGIN_DIRS"]].flatMap(value => (value ?? "").split(delimiter))
    .map(dir => dir.trim()).filter(Boolean).map(dir => isAbsolute(dir) ? dir : resolve(cwd, dir));
  return { tiers, managed: hasManaged, tierSources, managedOnly: strict || hasManaged && (managed["allowManagedModsOnly"] === true || [readPolicy(managedPath), ...extras].some(settings => settings["allowManagedModsOnly"] === true)), safeMode: safeMode(env), companyPlugins, configs, dirs: [...new Set([...companyPluginFolders(env), ...(managedPolicy(env).sessionPluginsDisabled ? [] : dirs)])] };
}

export function modTierOf(policy: PluginPolicy, name: string, source: string, fromCompany: boolean): ModTier {
  const tier = policy.tiers.get(name) ?? "user", expected = policy.tierSources.get(name);
  if (tier === "user" || !policy.managed || fromCompany) return tier;
  return source.startsWith("dir:") || expected !== undefined && expected !== source ? "user" : tier;
}
