import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";

export const pluginsRoot = (env: NodeJS.ProcessEnv): string => join(talosConfigDir(env), "plugins");
export const pluginsSettingsFile = (env: NodeJS.ProcessEnv): string => join(talosConfigDir(env), "plugins.json");
export const pluginName = (value: unknown): string => {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value) || ["constructor", "prototype", "__proto__"].includes(value)) throw new Error("Nome plugin non valido (usa lettere minuscole, numeri e trattini).");
  return value;
};
export function pluginPath(root: string, path: string): string {
  if (isAbsolute(path) || path.includes("\\") || path.split("/").includes("..") || path.includes("\0")) throw new Error("Percorso del plugin non contenuto nel pacchetto.");
  const target = resolve(root, path), base = realpathSync(root);
  const rel = relative(resolve(root), target);
  if (rel.startsWith(".." + sep) || rel === ".." || isAbsolute(rel)) throw new Error("Percorso esterno al plugin.");
  let current = resolve(root);
  for (const part of rel.split(sep).filter(Boolean)) {
    current = join(current, part);
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new Error("Collegamenti simbolici non supportati nei plugin.");
  }
  if (existsSync(target)) {
    const real = relative(base, realpathSync(target));
    if (real.startsWith(".." + sep) || real === ".." || isAbsolute(real)) throw new Error("Percorso esterno al plugin.");
  }
  return target;
}
export function pluginJson(file: string): Record<string, unknown> {
  if (lstatSync(file).size > 2 * 1024 * 1024) throw new Error("Manifest troppo grande.");
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Manifest JSON non valido.");
  return parsed;
}
export function pluginFiles(root: string, path: string, match: (file: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (file: string, depth: number) => {
    if (!existsSync(file)) return;
    if (depth > 12 || out.length >= 1000) throw new Error("Pacchetto troppo grande o annidato.");
    const stat = lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error("Il pacchetto contiene un collegamento simbolico.");
    if (stat.isFile()) { if (match(file)) out.push(file); return; }
    if (!stat.isDirectory()) throw new Error("Tipo di file non supportato.");
    for (const entry of readdirSync(file)) if (!["node_modules", ".git"].includes(entry)) walk(join(file, entry), depth + 1);
  };
  walk(pluginPath(root, path), 0);
  return out;
}
