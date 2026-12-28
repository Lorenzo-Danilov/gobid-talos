import type { ToolContext } from "../core/types.js";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import { installedPlugins, installedPluginRoot } from "./store.js";
import { dependencyVersionMatches } from "./dependencies.js";
import { pluginEngineError } from "./plugin-engines.js";
import { TALOS_VERSION } from "../core/version.js";
import { marketplaceEntries, marketplaceRename, marketplaces, missingFromCatalog } from "./marketplaces.js";
import { assertMarketplace } from "./marketplace-policy.js";
import { preparePluginSource } from "./sources.js";
import { pluginDigest } from "./files.js";
import { remoteTags, taggedPluginSource, type ListTags } from "./dependency-tags.js";
import { commitPluginGraph, pluginGraphSnapshot } from "./graph-transaction.js";
import { commitPluginScopeGraph, pluginScopeGraphSnapshot } from "./scope-transaction.js";
import { pluginScopeView } from "./scopes.js";

export async function installPluginPlan(env: NodeJS.ProcessEnv, directory: string, enabled: boolean, source: string, ctx: ToolContext, replaceRoot = false, scope?: "project" | "local", newDependencies = true, tagsOf: ListTags = remoteTags): Promise<PluginDescriptor> {
  const view = pluginScopeView(env, scope ?? "user");
  const root = inspectPlugin(directory), existing = installedPlugins(view), snapshot = pluginGraphSnapshot(env), scopeSnapshot = scope ? pluginScopeGraphSnapshot(env) : undefined;
  const planned = new Map<string, PluginDescriptor>(), order: PluginDescriptor[] = [], visiting = new Set<string>(), cleanup: (() => void)[] = [];
  const provenance = new Map<string, string>([[root.name, source]]), digests = new Map<string, string>();
  const visit = async (plugin: PluginDescriptor, depth: number): Promise<void> => {
    ctx.signal.throwIfAborted();
    if (depth > 20 || order.length >= 100) throw new Error("Grafo delle dipendenze troppo grande");
    if (visiting.has(plugin.name)) throw new Error("Dipendenze plugin cicliche"); if (planned.has(plugin.name)) return;
    const engineError = pluginEngineError(plugin.engines, TALOS_VERSION);
    if (engineError) throw new Error(`${plugin.name}: ${engineError}`);
    visiting.add(plugin.name);
    for (const dependency of scope && !enabled ? [] : plugin.dependencies ?? []) {
      if (dependency.name === root.name) { await visit(root, depth + 1); continue; }
      const installed = existing.find(record => record.name === dependency.name);
      let descriptor = planned.get(dependency.name);
      if (descriptor) {
        if (!dependencyVersionMatches(descriptor.version, dependency.version)) throw new Error("Vincoli di versione incompatibili: " + dependency.name);
        if (dependency.marketplace && provenance.get(descriptor.name) !== `${dependency.name}@${dependency.marketplace}`) throw new Error("Provenienza dipendenza incompatibile");
        continue;
      }
      if (installed) {
        descriptor = inspectPlugin(installedPluginRoot(view, installed.name));
        if (dependency.marketplace && installed.source !== `${dependency.name}@${dependency.marketplace}`) throw new Error(`Provenienza della dipendenza non corrispondente: ${dependency.name}`);
        if (!scope && (!enabled || installed.enabled) && dependencyVersionMatches(descriptor.version, dependency.version)) continue;
        if (dependencyVersionMatches(descriptor.version, dependency.version)) provenance.set(descriptor.name, installed.source);
        else descriptor = undefined;
      }
      if (!descriptor) {
        const candidates = marketplaceEntries(env, dependency.marketplace).filter(entry => entry.label === dependency.name);
        if (candidates.length !== 1 && dependency.optional) continue;
        if (candidates.length !== 1) {
          const renamed = dependency.marketplace ? marketplaceRename(env, dependency.marketplace, dependency.name) : undefined;
          throw new Error(renamed === undefined ? `Dipendenza non risolta o ambigua: ${dependency.name}. Registra il marketplace corretto.` : missingFromCatalog(env, dependency.marketplace!, dependency.name));
        }
        const candidate = candidates[0]!, prepared = await preparePluginSource(candidate.path, ctx.cwd, env, ctx.signal); cleanup.push(prepared.cleanup);
        descriptor = inspectPlugin(prepared.path);
        if (!dependencyVersionMatches(descriptor.version, dependency.version)) {
          const market = marketplaces(env).find(item => item.name === candidate.marketplace)!, tagged = await taggedPluginSource(dependency.name, dependency.version, candidate.path, market, env, ctx.signal, tagsOf);
          if (tagged) { const older = await preparePluginSource(tagged, ctx.cwd, env, ctx.signal); cleanup.push(older.cleanup); descriptor = inspectPlugin(older.path); }
        }
        if (descriptor.name !== dependency.name) throw new Error("Identità della dipendenza diversa dal catalogo");
        provenance.set(descriptor.name, `${descriptor.name}@${candidate.marketplace}`);
      }
      if (dependency.optional && (!dependencyVersionMatches(descriptor.version, dependency.version) || pluginEngineError(descriptor.engines, TALOS_VERSION))) continue;
      if (!dependencyVersionMatches(descriptor.version, dependency.version)) throw new Error(`Versione della dipendenza non compatibile: ${dependency.name}`);
      await visit(descriptor, depth + 1);
    }
    visiting.delete(plugin.name); planned.set(plugin.name, plugin); digests.set(plugin.name, pluginDigest(plugin.root)); order.push(plugin);
  };
  try {
    await visit(root, 0);
    for (const plugin of order) {
      const from = provenance.get(plugin.name)!, market = from.startsWith(`${plugin.name}@`) ? marketplaces(env).find(item => item.name === from.slice(plugin.name.length + 1)) : undefined;
      assertMarketplace(env, market?.source ?? from, ctx.cwd);
    }
    const added = order.filter(plugin => plugin.name !== root.name && !existing.some(record => record.name === plugin.name));
    if (!newDependencies && added.length) throw new Error(`L'aggiornamento di ${root.name} chiede plugin nuovi (${added.map(plugin => plugin.name).join(", ")}): aggiornalo a mano per esaminarli`);
    if (order.length > 1 && !await ctx.confirm("plugin_dependencies", `Installa/aggiorna e ${enabled ? "attiva" : "conserva disattivato"} questi pacchetti insieme:\n${order.map(plugin => `${plugin.name}@${plugin.version} · ${plugin.hooks.length} hook · ${Object.keys(plugin.mcp).length} MCP · ${plugin.entry ? "codice nativo" : "componenti dichiarativi"}`).join("\n")}`, ctx.signal)) throw new Error("Dipendenze non autorizzate");
    const entries = order.map(plugin => ({ plugin, digest: digests.get(plugin.name)!, enabled, source: provenance.get(plugin.name)!, replace: plugin.name === root.name ? replaceRoot : existing.some(record => record.name === plugin.name) }));
    if (scope) commitPluginScopeGraph(env, scope, entries, scopeSnapshot!, ctx.signal);
    else commitPluginGraph(env, entries, snapshot, ctx.signal);
    return inspectPlugin(installedPluginRoot(view, root.name));
  } finally { for (const dispose of cleanup.reverse()) dispose(); }
}
