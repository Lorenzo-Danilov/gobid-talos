import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { object, pluginPath } from "./paths.js";
import type { PluginDescriptor } from "./manifest.js";

export interface EvalMarketplace { readonly file: string; readonly name: string; readonly digest: string }
const inside = (parent: string, path: string) => { const rel = relative(parent, path); return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel); };
export function evalMarketplace(plugin: PluginDescriptor, name: string, roots: readonly string[]): EvalMarketplace {
  let boundary = dirname(roots[0]!);
  for (const root of roots) while (!inside(boundary, root) && dirname(boundary) !== boundary) boundary = dirname(boundary);
  for (let directory = dirname(plugin.root), depth = 0; inside(boundary, directory) && depth <= 20; directory = dirname(directory), depth++) {
    const file = [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json", ".codex-plugin/marketplace.json", "marketplace.json"].map(path => pluginPath(directory, path)).find(existsSync);
    if (file) {
      if (!lstatSync(file).isFile() || lstatSync(file).size > 2 * 1024 * 1024) throw new Error("Catalogo eval non valido");
      const bytes = readFileSync(file), catalog = object(JSON.parse(bytes.toString("utf8")));
      if (catalog["name"] === name) {
        const entries = catalog["plugins"];
        if (!Array.isArray(entries) || entries.length > 500) throw new Error("Catalogo eval non valido");
        const rows = entries.map(object).filter(row => row["name"] === plugin.name);
        if (rows.length !== 1) throw new Error("Identità dipendenza assente o ambigua nel marketplace eval");
        const source = rows[0]!["source"], path = typeof source === "string" ? source : object(source)["path"];
        if (typeof path !== "string" || /^(?:https?|git):/.test(path)) throw new Error("La dipendenza eval deve essere inclusa come directory locale");
        const target = pluginPath(directory, path);
        if (!existsSync(target) || realpathSync(target) !== plugin.root) throw new Error("La dipendenza eval non corrisponde alla sorgente del marketplace");
        return { file, name, digest: createHash("sha256").update(bytes).digest("hex") };
      }
    }
    if (directory === boundary || dirname(directory) === directory) break;
  }
  throw new Error("Provenienza marketplace non verificabile nel grafo locale eval: " + plugin.name);
}
