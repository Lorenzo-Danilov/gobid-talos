import { evalMarketplace, type EvalMarketplace } from "./eval-marketplace.js";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import { dependencyVersionMatches } from "./dependencies.js";

export interface EvalPluginDescriptor extends PluginDescriptor { evalMarketplace?: EvalMarketplace }

export function resolveEvalPluginGraph(directory: string, caseDirectory: string, paths?: readonly string[]): EvalPluginDescriptor[] {
  const roots = paths ?? [directory];
  if (!roots.length || roots.length > 100) throw new Error("Eval plugins richiede da 1 a 100 directory");
  const plugins = new Map<string, EvalPluginDescriptor>();
  for (const path of roots) {
    const root = realpathSync(paths ? resolve(caseDirectory, path) : path), plugin = inspectPlugin(root);
    const previous = plugins.get(plugin.name);
    if (previous && previous.root !== root) throw new Error("Identità plugin eval duplicata: " + plugin.name);
    if (plugin.entry) throw new Error("Eval di entry point Talos non ancora supportato nel runtime isolato");
    plugins.set(plugin.name, plugin);
  }
  const visiting = new Set<string>(), visited = new Set<string>(), ordered: EvalPluginDescriptor[] = [];
  const visit = (plugin: EvalPluginDescriptor, depth: number) => {
    if (depth > 20 || visiting.has(plugin.name)) throw new Error("Grafo plugin eval ciclico o troppo profondo");
    if (visited.has(plugin.name)) return;
    visiting.add(plugin.name);
    for (const dependency of plugin.dependencies ?? []) {
      const target = plugins.get(dependency.name);
      if (!target || !dependencyVersionMatches(target.version, dependency.version)) throw new Error("Dipendenza eval assente o incompatibile: " + dependency.name);
      if (dependency.marketplace) {
        const catalog = evalMarketplace(target, dependency.marketplace, [...plugins.values()].map(plugin => plugin.root));
        if (target.evalMarketplace && JSON.stringify(target.evalMarketplace) !== JSON.stringify(catalog)) throw new Error("Provenienza della dipendenza eval ambigua");
        target.evalMarketplace = catalog;
      }
      visit(target, depth + 1);
    }
    visiting.delete(plugin.name); visited.add(plugin.name); ordered.push(plugin);
  };
  for (const plugin of plugins.values()) visit(plugin, 0);
  return ordered;
}
