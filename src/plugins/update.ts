import { isRemotePlugin } from "./catalog-entries.js";
import { pluginScopeView, type PluginScope } from "./scopes.js";
import { pluginScopeGraphSnapshot } from "./scope-transaction.js";
import { installPluginPlan } from "./install-plan.js";
import { join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { offlineMode } from "../core/offline.js";
import { readConfigObject } from "../core/config-storage.js";
import type { ToolContext } from "../core/types.js";
import { pluginName } from "./paths.js";
import { inspectPlugin } from "./manifest.js";
import { pluginDigest } from "./files.js";
import { installedPlugins, installedPluginRoot } from "./store.js";
import { marketplaces, marketplaceEntries, missingFromCatalog, refreshMarketplace } from "./marketplaces.js";
import { preparePluginSource, pluginCandidates } from "./sources.js";
import { recordOrEmpty } from "../core/values.js";

export async function updateInstalledPlugin(env: NodeJS.ProcessEnv, name: string, ctx: ToolContext, force = false, targetScope?: PluginScope, newDependencies = true): Promise<{ name: string; version: string; previousVersion: string; changed: boolean }> {
  if (targetScope) env = pluginScopeView(env, targetScope);
  pluginName(name); const record = installedPlugins(env).find(item => item.name === name); if (!record) throw new Error("Plugin non installato");
  const root = installedPluginRoot(env, name), current = inspectPlugin(root), index = join(talosConfigDir(env), "plugins.json"), metadata = recordOrEmpty(recordOrEmpty(readConfigObject(index)["plugins"])[name]);
  const selectedScope = targetScope ?? record.scope ?? "user", scopedSnapshot = selectedScope === "user" ? undefined : pluginScopeGraphSnapshot(env);
  if (!force && record.digest !== pluginDigest(root)) throw new Error("Plugin modificato localmente o privo di baseline: confronta i file prima di usare force");
  const scoped = /^([^@]+)@([^@]+)$/.exec(record.source), candidate = scoped ? marketplaceEntries(env, scoped[2]).find(entry => entry.label === scoped[1]) : undefined;
  if (scoped && !candidate) throw new Error(missingFromCatalog(env, scoped[2]!, scoped[1]!));
  const prepared = await preparePluginSource(candidate?.path ?? record.source, ctx.cwd, env, ctx.signal); let nested: typeof prepared | undefined;
  try {
    const choice = pluginCandidates(prepared.path).find(entry => entry.label === name); if (!choice) throw new Error("La sorgente aggiornata non contiene questo plugin");
    let directory = choice.path;
    if (isRemotePlugin(directory)) { nested = await preparePluginSource(directory, ctx.cwd, env, ctx.signal); directory = nested.path; }
    const next = inspectPlugin(directory); if (next.name !== name) throw new Error("Identità del plugin aggiornata non valida");
    const previewDigest = pluginDigest(directory);
    if (previewDigest === record.digest) return { name, version: current.version, previousVersion: current.version, changed: false };
    if (!await ctx.confirm("plugin_update", `${name}: ${current.version} → ${next.version}\n${force ? "Sostituisce la versione selezionata anche se modificata localmente.\n" : ""}${next.skills.length} skill · ${next.hooks.length} hook · ${Object.keys(next.mcp).length} MCP\n${next.warnings.join("\n")}\nLa versione precedente resta disponibile per i processi già avviati.`, ctx.signal)) throw new Error("Aggiornamento non autorizzato");
    if (pluginDigest(directory) !== previewDigest) throw new Error("Sorgente plugin cambiata durante la conferma: riesamina l’aggiornamento");
    if (selectedScope === "project" || selectedScope === "local") {
      ctx.signal.throwIfAborted();
      if (pluginScopeGraphSnapshot(env) !== scopedSnapshot) throw new Error("Scope plugin cambiato durante la conferma: nessun puntatore modificato");
      if (!force && pluginDigest(root) !== record.digest) throw new Error("Plugin modificato durante la conferma: file conservati");
      await installPluginPlan(env, directory, record.enabled, record.source, ctx, true, selectedScope, newDependencies);
      return { name, version: next.version, previousVersion: current.version, changed: true };
    }
    if (JSON.stringify(recordOrEmpty(recordOrEmpty(readConfigObject(index)["plugins"])[name])) !== JSON.stringify(metadata)) throw new Error("Plugin cambiato durante la conferma: riesamina l’aggiornamento");
    if (!force && pluginDigest(root) !== record.digest) throw new Error("Plugin modificato durante la conferma: file conservati");
    await installPluginPlan(env, directory, record.enabled, record.source, ctx, true, undefined, newDependencies);
    return { name, version: next.version, previousVersion: current.version, changed: true };
  } finally { nested?.cleanup(); prepared.cleanup(); }
}

export function startMarketplaceUpdates(env: NodeJS.ProcessEnv, cwd: string): () => void {
  if (offlineMode(env)) return () => {};
  const controller = new AbortController(); let running = false;
  const update = async () => {
    if (running || controller.signal.aborted) return; running = true;
    try {
      for (const marketplace of marketplaces(env).filter(item => item.autoUpdate)) {
        if (controller.signal.aborted) break;
        try {
          await refreshMarketplace(env, marketplace.source, controller.signal, marketplace.name);
          for (const plugin of installedPlugins(env).filter(plugin => plugin.source.endsWith("@" + marketplace.name))) {
            await updateInstalledPlugin(env, plugin.name, { cwd, env, signal: controller.signal, confirm: async () => true }, false, undefined, false).catch(() => {});
          }
        } catch { }
      }
    } finally { running = false; }
  };
  const initial = setTimeout(() => { void update(); }, 1000), timer = setInterval(() => { void update(); }, 15 * 60 * 1000); initial.unref(); timer.unref();
  return () => { controller.abort(); clearTimeout(initial); clearInterval(timer); };
}
