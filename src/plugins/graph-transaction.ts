import { join, relative } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { withPluginCacheLock } from "./version-lifecycle.js";
import { cachePluginVersion } from "./version-cache.js";
import { pluginDigest } from "./files.js";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import { dependencyVersionMatches } from "./dependencies.js";
import { pluginPath } from "./paths.js";
import { recordOrEmpty } from "../core/values.js";
export interface PluginGraphEntry { readonly plugin: PluginDescriptor; readonly digest: string; readonly source: string; readonly enabled: boolean; readonly replace: boolean }
export const pluginGraphSnapshot = (env: NodeJS.ProcessEnv) => recordOrEmpty(readConfigObject(join(talosConfigDir(env), "plugins.json"))["plugins"]);
export function pluginGraphErrors(env: NodeJS.ProcessEnv, records: Record<string, unknown>, selectedRoot?: (name: string, row: Record<string, unknown>) => string): Set<string> {
  const errors = new Set<string>(), descriptors = new Map<string, PluginDescriptor>(), root = join(talosConfigDir(env), "plugins");
  for (const [name, value] of Object.entries(records)) if (recordOrEmpty(value)["enabled"] === true) {
    try { descriptors.set(name, inspectPlugin(selectedRoot ? selectedRoot(name, recordOrEmpty(value)) : pluginPath(root, typeof recordOrEmpty(value)["root"] === "string" ? recordOrEmpty(value)["root"] as string : name))); }
    catch { errors.add(name + ":unreadable"); }
  }
  for (const [name, plugin] of descriptors) for (const dependency of plugin.dependencies ?? []) {
    if (dependency.optional) continue;
    const target = descriptors.get(dependency.name);
    if (!target || !dependencyVersionMatches(target.version, dependency.version) || dependency.marketplace && recordOrEmpty(records[dependency.name])["source"] !== `${dependency.name}@${dependency.marketplace}`) errors.add(name + ":dependency:" + dependency.name);
  }
  const visited = new Set<string>(), visiting = new Set<string>();
  const visit = (name: string) => { if (visiting.has(name)) { errors.add("cycle:" + name); return; } if (visited.has(name)) return; visiting.add(name); for (const dependency of descriptors.get(name)?.dependencies ?? []) if (!dependency.optional || descriptors.has(dependency.name)) visit(dependency.name); visiting.delete(name); visited.add(name); };
  for (const name of descriptors.keys()) visit(name);
  return errors;
}
export function commitPluginGraph(env: NodeJS.ProcessEnv, entries: readonly PluginGraphEntry[], expected: Record<string, unknown>, signal: AbortSignal): void {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Configurazione globale disattivata");
  withPluginCacheLock(env, () => {
    signal.throwIfAborted();
    const prepared = entries.map(entry => {
      if (pluginDigest(entry.plugin.root) !== entry.digest) throw new Error("Sorgente plugin cambiata dopo l’anteprima: riesamina il grafo");
      const version = cachePluginVersion(env, entry.plugin.root);
      if (version.plugin.name !== entry.plugin.name || version.plugin.version !== entry.plugin.version || version.pinnedDigest !== entry.digest) throw new Error("Identità o contenuto plugin cambiato durante la preparazione");
      return { entry, version };
    });
    const index = join(talosConfigDir(env), "plugins.json"), cache = join(talosConfigDir(env), "plugins");
    const previous = expected;
    {
      const next = { ...previous };
      for (const { entry, version } of prepared) {
        const name = entry.plugin.name, existing = recordOrEmpty(previous[name]);
        if (Object.hasOwn(previous, name) && !entry.replace) throw new Error("Plugin già installato: " + name);
        const options = Object.fromEntries(Object.entries(recordOrEmpty(existing["options"])).filter(([key]) => Object.hasOwn(version.plugin.userConfig, key) || ["agent", "outputStyle"].includes(key)));
        next[name] = { ...existing, name, root: relative(cache, version.plugin.root).replace(/\\/g, "/"), digest: version.pinnedDigest, enabled: entry.enabled, source: entry.source, installedAt: existing["installedAt"] ?? Date.now(), updatedAt: Date.now(), options };
      }
      const before = pluginGraphErrors(env, previous), after = pluginGraphErrors(env, next);
      for (const error of after) if (!before.has(error) || entries.some(entry => error.startsWith(entry.plugin.name + ":"))) throw new Error("Grafo plugin incompatibile: " + error);
      updateConfigObject(index, current => {
        signal.throwIfAborted();
        if (JSON.stringify(recordOrEmpty(current["plugins"])) !== JSON.stringify(expected)) throw new Error("Catalogo plugin cambiato durante la conferma: nessun puntatore del grafo modificato");
        return { ...current, plugins: next };
      });
    }
  });
}
