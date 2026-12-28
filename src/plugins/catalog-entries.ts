import { existsSync } from "node:fs";
import { join } from "node:path";
import { recordOrEmpty } from "../core/values.js";
import { inspectPlugin } from "./manifest.js";
import { pluginJson, pluginPath } from "./paths.js";
import type { PluginCandidate } from "./sources.js";

const CATALOGS = [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json", ".codex-plugin/marketplace.json", "marketplace.json"];
const MAX_ENTRIES = 500;
export interface CatalogEntry { readonly name: string; readonly candidate?: PluginCandidate; readonly problem?: string }

export const isRemotePlugin = (path: string): boolean => path.startsWith("https://") || path.startsWith("npm:");
export const catalogFile = (directory: string): string | undefined => CATALOGS.find(path => existsSync(join(directory, path)));
const text = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;

function remoteAddress(source: Readonly<Record<string, unknown>>, location: unknown): string | undefined {
  const kind = text(source["source"]);
  if (kind === "npm") {
    const name = text(source["package"]), registry = text(source["registry"]);
    if (!name) throw new Error("manca package");
    return `npm:${name}${text(source["version"]) ? "@" + text(source["version"]) : ""}${registry ? "#registry=" + registry : ""}`;
  }
  const repository = text(source["repo"]) ?? text(source["url"]) ?? (typeof location === "string" && location.startsWith("https://") ? location : undefined);
  if (!repository) { if (kind && kind !== "local" && kind !== "directory") throw new Error(`fonte ${kind} non supportata o incompleta`); return undefined; }
  const address = /^[\w.-]+\/[\w.-]+$/.test(repository) ? `https://github.com/${repository}.git` : repository;
  if (!address.startsWith("https://")) throw new Error("serve un indirizzo https");
  const commit = text(source["sha"]) ?? text(source["commit"]), ref = text(source["ref"]), folder = kind === "git-subdir" ? text(source["path"]) : undefined;
  if (kind === "git-subdir" && !folder) throw new Error("manca path");
  const place = commit ? "commit=" + commit : ref ?? "";
  return address + (place || folder ? "#" + place : "") + (folder ? "&path=" + folder.replace(/^\.\//, "") : "");
}

export function catalogRename(directory: string, name: string): string | null | undefined {
  const file = catalogFile(directory), renames = file ? recordOrEmpty(pluginJson(join(directory, file))["renames"]) : {}, seen = new Set<string>();
  let current: string | null | undefined;
  for (let key = name; Object.hasOwn(renames, key) && !seen.has(key); key = current) {
    seen.add(key);
    current = text(renames[key]) ?? null;
    if (current === null) return null;
  }
  return current;
}

export function catalogEntries(directory: string, source: string): readonly CatalogEntry[] {
  const file = catalogFile(directory);
  if (!file) return [];
  const data = pluginJson(join(directory, file));
  if (!Array.isArray(data["plugins"])) return [{ name: "plugins", problem: "serve un elenco di plugin" }];
  const seen = new Set<string>();
  return data["plugins"].slice(0, MAX_ENTRIES).map((raw, index): CatalogEntry => {
    const row = recordOrEmpty(raw), location = row["source"], config = recordOrEmpty(location), name = text(row["name"]) ?? `voce ${index + 1}`;
    const relevance = row["relevance"] === undefined ? {} : { relevance: row["relevance"] };
    try {
      const repeated = seen.has(name) ? { problem: "nome ripetuto nel catalogo" } : {};
      seen.add(name);
      const remote = remoteAddress(config, location);
      if (remote) return { name, candidate: { label: text(row["name"]) ?? remote, path: remote, source, ...relevance }, ...repeated };
      const path = typeof location === "string" ? location : config["path"];
      if (typeof path !== "string") throw new Error("manca source");
      if (/^https?:|^git:/.test(path)) throw new Error("serve un indirizzo https");
      const folder = pluginPath(directory, path);
      if (!existsSync(folder)) throw new Error(`cartella inesistente: ${path}`);
      const plugin = inspectPlugin(folder);
      return { name, candidate: { label: plugin.name, path: plugin.root, source: String(data["name"] ?? source), ...relevance }, ...repeated,
        ...(text(row["name"]) && plugin.name !== name ? { problem: `il plugin si chiama ${plugin.name}: si installa con quel nome` } : {}) };
    } catch (error) { return { name, problem: (error as Error).message }; }
  });
}
