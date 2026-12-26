import { foldPathCase } from "../core/path-inside.js";
import { realpathSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
export interface McpRoot { readonly uri: string; readonly name: string }
export function mcpRootPaths(cwd: string, paths: readonly string[] = []): readonly string[] {
  if (paths.length > 33) throw new Error("Troppe root MCP");
  const directories = [cwd, ...paths].map(path => {
    if (typeof path !== "string" || !path || path.includes("\0")) throw new Error("Root MCP non valida");
    const canonical = realpathSync(resolve(cwd, path));
    if (!statSync(canonical).isDirectory()) throw new Error("La root MCP non è una directory");
    return canonical;
  });
  const seen = new Set<string>();
  const roots = directories.filter(path => { const key = foldPathCase(path); if (seen.has(key)) return false; seen.add(key); return true; });
  if (roots.length > 33) throw new Error("Troppe root MCP");
  return Object.freeze(roots);
}
export function mcpRoots(cwd: string, paths: readonly string[] = []): readonly McpRoot[] {
  return Object.freeze(mcpRootPaths(cwd, paths).map((path, index) => Object.freeze({ uri: pathToFileURL(path).href, name: index === 0 ? "workspace" : basename(path) || path })));
}
