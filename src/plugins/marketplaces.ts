import { cpSync, existsSync, lstatSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { randomUUID } from "node:crypto";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { pluginJson, pluginName, pluginsSettingsFile } from "./paths.js";
import { pluginCandidates, preparePluginSource, type PluginCandidate } from "./sources.js";
import { recordOrEmpty } from "../core/values.js";
import { catalogEntries, catalogRename } from "./catalog-entries.js";
import { managedPolicy } from "../core/managed-policy.js";
import { assertMarketplace, permittedMarketplace } from "./marketplace-policy.js";

export interface Marketplace { readonly name: string; readonly source: string; readonly path: string; readonly updatedAt: number; readonly autoUpdate: boolean }
export function marketplaces(env: NodeJS.ProcessEnv): readonly Marketplace[] {
  const data = readConfigObject(pluginsSettingsFile(env));
  return Object.entries(recordOrEmpty(data["marketplaceRecords"])).flatMap(([name, value]) => {
    const row = recordOrEmpty(value); return typeof row["source"] === "string" && typeof row["path"] === "string" ? [{ name, source: row["source"], path: row["path"], updatedAt: Number(row["updatedAt"]) || 0, autoUpdate: row["autoUpdate"] === true }] : [];
  });
}
export function marketplaceEntries(env: NodeJS.ProcessEnv, name?: string): readonly (PluginCandidate & { marketplace: string })[] {
  return marketplaces(env).filter(market => (!name || market.name === name) && permittedMarketplace(env, market.source)).flatMap(market => pluginCandidates(market.path, market.name).map(entry => ({ ...entry, marketplace: market.name })));
}
export function marketplaceRename(env: NodeJS.ProcessEnv, marketplace: string, name: string): string | null | undefined {
  const market = marketplaces(env).find(item => item.name === marketplace);
  return market && permittedMarketplace(env, market.source) ? catalogRename(market.path, name) : undefined;
}
export function missingFromCatalog(env: NodeJS.ProcessEnv, marketplace: string, name: string): string {
  const renamed = marketplaceRename(env, marketplace, name);
  if (renamed === null) return `${name} e' stato tolto dal catalogo ${marketplace}: quello installato resta, senza aggiornamenti`;
  return renamed ? `${name} ora si chiama ${renamed}: installa ${renamed}@${marketplace} e rimuovi ${name}` : `${name} non e' piu' nel catalogo ${marketplace}`;
}
export function marketplaceProblems(env: NodeJS.ProcessEnv, name?: string): readonly { readonly marketplace: string; readonly plugin: string; readonly problem: string }[] {
  return marketplaces(env).filter(market => !name || market.name === name).flatMap(market => {
    try { return catalogEntries(market.path, market.name).flatMap(entry => entry.problem ? [{ marketplace: market.name, plugin: entry.name, problem: entry.problem }] : []); }
    catch (error) { return [{ marketplace: market.name, plugin: "", problem: (error as Error).message }]; }
  });
}
export function installedSourcePermitted(env: NodeJS.ProcessEnv, source: string): boolean {
  const { allowedMarketplaces, deniedMarketplaces } = managedPolicy(env);
  if (!allowedMarketplaces && !deniedMarketplaces?.length) return true;
  const catalog = /^[^@/\\]+@([^@/\\]+)$/.exec(source)?.[1];
  if (catalog) { const market = marketplaces(env).find(item => item.name === catalog); return market ? permittedMarketplace(env, market.source) : !allowedMarketplaces; }
  return !(/^https?:\/\//.test(source) || /^[\w.-]+\/[\w.-]+$/.test(source)) || permittedMarketplace(env, source.replace(/#.*$/, ""));
}
export async function refreshMarketplace(env: NodeJS.ProcessEnv, source: string, signal: AbortSignal, expectedName?: string, cwd = process.cwd()): Promise<Marketplace> {
  assertMarketplace(env, source, cwd);
  const prepared = await preparePluginSource(source, cwd, env, signal);
  try {
    const manifest = [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json", ".codex-plugin/marketplace.json", "marketplace.json"].map(path => join(prepared.path, path)).find(existsSync);
    if (!manifest) throw new Error("Catalogo marketplace non trovato");
    const data = pluginJson(manifest), name = pluginName(data["name"]);
    if (expectedName && expectedName !== name) throw new Error("Il marketplace remoto ha cambiato identità");
    const existing = marketplaces(env).find(item => item.name === name);
    if (existing && existing.source !== source) throw new Error("Un marketplace con questo nome usa una sorgente diversa");
    let path = prepared.path;
    if (/^https?:\/\//.test(source) || /^[\w.-]+\/[\w.-]+$/.test(source)) {
      const root = join(talosConfigDir(env), "marketplace-cache"), target = join(root, name), staging = join(root, ".staging-" + randomUUID()), backup = join(root, ".old-" + randomUUID());
      mkdirSync(root, { recursive: true, mode: 0o700 }); let files = 0, bytes = 0, swapped = false;
      try {
        cpSync(prepared.path, staging, { recursive: true, filter: from => {
          const parts = relative(prepared.path, from).split(/[\\/]/), stat = lstatSync(from);
          if (parts.includes(".git") || parts[0] === "node_modules" || parts.includes("node_modules") && stat.isSymbolicLink()) return false;
          if (stat.isSymbolicLink() || ++files > 30000 || (bytes += stat.isFile() ? stat.size : 0) > 200 * 1024 * 1024) throw new Error("Catalogo troppo grande o con collegamenti simbolici");
          return true;
        } });
        signal.throwIfAborted(); if (existsSync(target)) renameSync(target, backup);
        try { renameSync(staging, target); swapped = true; } catch (error) { if (existsSync(backup)) renameSync(backup, target); throw error; }
        path = target;
      } finally { rmSync(staging, { recursive: true, force: true }); if (swapped) rmSync(backup, { recursive: true, force: true }); }
    }
    const record = { name, source, path, updatedAt: Date.now(), autoUpdate: existing?.autoUpdate ?? false };
    updateConfigObject(pluginsSettingsFile(env), current => ({ ...current, marketplaceRecords: { ...recordOrEmpty(current["marketplaceRecords"]), [name]: record },
      marketplaces: [...new Set([...(Array.isArray(current["marketplaces"]) ? current["marketplaces"] as string[] : []), source])] }));
    return record;
  } finally { prepared.cleanup(); }
}
export function configureMarketplace(env: NodeJS.ProcessEnv, name: string, autoUpdate: boolean | null): void {
  const record = marketplaces(env).find(item => item.name === name); if (!record) throw new Error("Marketplace non registrato");
  updateConfigObject(pluginsSettingsFile(env), current => {
    const records = { ...recordOrEmpty(current["marketplaceRecords"]) }; if (autoUpdate === null) delete records[name]; else records[name] = { ...record, autoUpdate };
    return { ...current, marketplaceRecords: records, ...(autoUpdate === null ? { marketplaces: (Array.isArray(current["marketplaces"]) ? current["marketplaces"] : []).filter(value => value !== record.source) } : {}) };
  });
}
