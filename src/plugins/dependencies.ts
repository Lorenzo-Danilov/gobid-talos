import { normalizePluginOptions } from "./options.js";
import type { InstalledPlugin } from "./store.js";
import type { PluginDescriptor } from "./manifest.js";
import { recordOrEmpty } from "../core/values.js";


export interface PluginDependency { readonly name: string; readonly marketplace?: string; readonly version?: string; readonly optional?: boolean }
export function dependencyVersionMatches(actual: string, range?: string): boolean {
  if (!range || range === "*" || range === "latest") return true;
  const parsed = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+[\w.-]+)?$/.exec(actual);
  if (!parsed) return actual === range;
  const current = parsed.slice(1, 4).map(Number);
  const compare = (target: number[]) => { for (let i = 0; i < 3; i++) if (current[i] !== target[i]) return current[i]! < target[i]! ? -1 : 1; return parsed[4] ? -1 : 0; };
  return range.split("||").some(branch => branch.trim().split(/\s+/).filter(Boolean).every(raw => {
    const match = /^(\^|~|>=|<=|>|<|=)?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/.exec(raw);
    if (!match) return actual === raw;
    const target = [Number(match[2]), /^\d+$/.test(match[3] ?? "") ? Number(match[3]) : 0, /^\d+$/.test(match[4] ?? "") ? Number(match[4]) : 0];
    const c = compare(target), op = match[1];
    if (op === ">=") return c >= 0; if (op === "<=") return c <= 0; if (op === ">") return c > 0; if (op === "<") return c < 0;
    if (op === "^") {
      const upper = target[0]! > 0 ? [target[0]! + 1, 0, 0] : target[1]! > 0 ? [0, target[1]! + 1, 0] : [0, 0, target[2]! + 1];
      return c >= 0 && compare(upper) < 0;
    }
    if (op === "~") return c >= 0 && compare(match[3] === undefined ? [target[0]! + 1, 0, 0] : [target[0]!, target[1]! + 1, 0]) < 0;
    if (match[3] === undefined || match[3] === "x" || match[3] === "*") return current[0] === target[0] && !parsed[4];
    if (match[4] === undefined || match[4] === "x" || match[4] === "*") return current[0] === target[0] && current[1] === target[1] && !parsed[4];
    return c === 0;
  }));
}

export function resolvePluginDependencies(records: readonly InstalledPlugin[], inspect: (name: string) => PluginDescriptor) {
  const entries = new Map<string, { record: InstalledPlugin; plugin: PluginDescriptor }>(), errors = new Map<string, string>();
  for (const record of records.filter(record => record.enabled)) {
    try {
      if (record.error) throw new Error(record.error);
      const plugin = inspect(record.name);
      normalizePluginOptions(plugin.userConfig, record.options);
      entries.set(record.name, { record, plugin });
    } catch (error) { errors.set(record.name, (error as Error).message); }
  }
  const ordered: { record: InstalledPlugin; plugin: PluginDescriptor }[] = [], visiting = new Set<string>(), visited = new Set<string>();
  const visit = (name: string): boolean => {
    if (errors.has(name)) return false;
    if (visited.has(name)) return true;
    const entry = entries.get(name); if (!entry) return false;
    if (visiting.has(name)) { errors.set(name, "Dipendenze plugin cicliche"); return false; }
    visiting.add(name);
    for (const dependency of entry.plugin.dependencies ?? []) {
      const target = entries.get(dependency.name);
      if (dependency.optional) {
        if (target && dependencyVersionMatches(target.plugin.version, dependency.version) && !visiting.has(dependency.name)) visit(dependency.name);
        continue;
      }
      if (!target || dependency.marketplace && target.record.source !== `${dependency.name}@${dependency.marketplace}` || !dependencyVersionMatches(target.plugin.version, dependency.version) || !visit(dependency.name)) {
        errors.set(name, `Dipendenza non disponibile o incompatibile: ${dependency.name}${dependency.version ? " " + dependency.version : ""}`);
        visiting.delete(name); return false;
      }
    }
    visiting.delete(name); visited.add(name); ordered.push(entry); return true;
  };
  for (const name of entries.keys()) visit(name);
  return { ordered, errors };
}
