import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createHash } from "node:crypto";

function walk(root: string, visit: (path: string, relative: string, mode: number, directory: boolean) => void, excluded: ReadonlySet<string> = new Set()): void {
  let files = 0, bytes = 0;
  const scan = (path: string, depth: number) => {
    if (excluded.has(resolve(path))) return;
    const stat = lstatSync(path); if (stat.isSymbolicLink() || depth > 16) throw new Error("Link o annidamento plugin non supportati");
    if (!stat.isDirectory() && (!stat.isFile() || ++files > 5000 || (bytes += stat.size) > 100 * 1024 * 1024)) throw new Error("Plugin troppo grande o file non supportato");
    visit(path, relative(root, path), stat.mode & 0o777, stat.isDirectory());
    if (stat.isDirectory()) for (const name of readdirSync(path).sort()) if (![".git", "node_modules"].includes(name)) scan(join(path, name), depth + 1);
  };
  scan(root, 0);
}
export function copyPluginDirectory(source: string, target: string, excludedPaths: readonly string[] = []): void {
  walk(source, (path, relative, mode, directory) => { const to = join(target, relative);
    if (directory) mkdirSync(to, { recursive: true, mode: 0o700 }); else { copyFileSync(path, to); chmodSync(to, mode); }
  }, new Set(excludedPaths.map(path => resolve(path))));
}
export function pluginDigest(root: string, excludedPaths: readonly string[] = []): string {
  const digest = createHash("sha256");
  walk(root, (path, relative, mode, directory) => { if (!directory) { digest.update(JSON.stringify([relative, mode])); digest.update(readFileSync(path)); } }, new Set(excludedPaths.map(path => resolve(path))));
  return digest.digest("hex");
}
