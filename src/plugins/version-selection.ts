import { installedPlugins, installedPluginRoot } from "./store.js";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import { dependencyVersionMatches } from "./dependencies.js";
import { pluginDigest } from "./files.js";
import { commitPluginScopeGraph, pluginScopeGraphSnapshot } from "./scope-transaction.js";
import { pluginScopeView } from "./scopes.js";
import type { PluginGraphEntry } from "./graph-transaction.js";

export function selectPluginVersion(env: NodeJS.ProcessEnv, source: string, scope: "project" | "local", enabled: boolean, provenance?: string) {
  if (env["TALOS_PLUGIN_PROJECT_TRUSTED"] !== "1") throw new Error("Scope plugin del progetto non fidato");
  const next = inspectPlugin(source), records = installedPlugins(env), expected = pluginScopeGraphSnapshot(env);
  if (!records.some(record => record.name === next.name)) throw new Error("Installa prima l’identità del plugin nella cache Talos");
  const entries: PluginGraphEntry[] = [], visiting = new Set<string>(), seen = new Set<string>();
  const visit = (plugin: PluginDescriptor, source: string) => {
    if (visiting.has(plugin.name)) throw new Error("Dipendenze plugin cicliche"); if (seen.has(plugin.name)) return;
    if (visiting.size >= 20 || entries.length >= 100) throw new Error("Grafo plugin troppo grande"); visiting.add(plugin.name);
    if (enabled) for (const dependency of plugin.dependencies ?? []) {
      const installed = records.find(record => record.name === dependency.name), target = dependency.name === next.name ? next : installed?.enabled ? inspectPlugin(installedPluginRoot(env, dependency.name)) : undefined;
      if (dependency.optional && (!target || !dependencyVersionMatches(target.version, dependency.version))) continue;
      if (!target || !dependencyVersionMatches(target.version, dependency.version)) throw new Error(`Versione ${plugin.name}: dipendenza ${dependency.name} mancante o incompatibile nello scope. Installa il grafo richiesto.`);
      const targetSource = dependency.name === next.name ? provenance ?? installed?.source ?? "" : installed?.source ?? "";
      if (dependency.marketplace && targetSource !== `${dependency.name}@${dependency.marketplace}`) throw new Error("Provenienza della dipendenza non corrispondente");
      visit(target, targetSource);
    }
    visiting.delete(plugin.name); seen.add(plugin.name);
    entries.push({ plugin, source, digest: pluginDigest(plugin.root), enabled, replace: true });
  };
  visit(next, provenance ?? records.find(record => record.name === next.name)?.source ?? source);
  commitPluginScopeGraph(env, scope, entries, expected, new AbortController().signal);
  return inspectPlugin(installedPluginRoot(pluginScopeView(env, scope), next.name));
}
