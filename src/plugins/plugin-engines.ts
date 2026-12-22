import { dependencyVersionMatches, type PluginDependency } from "./dependencies.js";
import { pluginName } from "./paths.js";
import { recordOrEmpty } from "../core/values.js";

export function pluginEngines(value: unknown, warnings: string[]): Readonly<Record<string, string>> {
  const engines: Record<string, string> = {};
  for (const [engine, range] of Object.entries(recordOrEmpty(value)).slice(0, 20)) {
    if (typeof range !== "string" || !range.trim() || range.length > 200) { warnings.push(`engines.${engine}: intervallo di versioni non valido, ignorato.`); continue; }
    engines[engine] = range.trim();
  }
  if (engines["claude-code"] && !engines["talos"]) warnings.push(`engines.claude-code (${engines["claude-code"]}): intervallo di Claude Code, non applicato a Talos; aggiungi engines.talos per vincolare Talos.`);
  return engines;
}

export function pluginEngineError(engines: Readonly<Record<string, string>> | undefined, talosVersion: string): string | undefined {
  const range = engines?.["talos"];
  if (!range || !/^\d+\.\d+\.\d+/.test(talosVersion) || dependencyVersionMatches(talosVersion, range)) return undefined;
  return `Il plugin richiede Talos ${range}; questa versione e' ${talosVersion}`;
}

export function optionalPluginDependencies(value: unknown): PluginDependency[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("optionalDependencies deve essere una lista");
  return value.slice(0, 100).map(raw => {
    const data = recordOrEmpty(raw), spec = typeof raw === "string" ? raw : String(data["name"] ?? "");
    const [name, marketplace] = spec.split("@"); pluginName(name);
    return { name: name!, optional: true, ...(marketplace || data["marketplace"] ? { marketplace: String(marketplace ?? data["marketplace"]) } : {}), ...(data["version"] ? { version: String(data["version"]) } : {}) };
  });
}
