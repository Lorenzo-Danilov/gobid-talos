import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createHash } from "node:crypto";

const OWN = { files: 5000, bytes: 100 * 1024 * 1024, depth: 16 }, PACKAGES = { files: 50_000, bytes: 500 * 1024 * 1024, depth: 64 };
const PACKAGE_LEFTOVERS: ReadonlySet<string> = new Set([".bin", ".cache"]);

function walk(root: string, visit: (path: string, relative: string, mode: number, directory: boolean) => void, excluded: ReadonlySet<string> = new Set(), packages = true): void {
  const own = { files: 0, bytes: 0 }, installed = { files: 0, bytes: 0 };
  const scan = (path: string, depth: number, inPackages: boolean) => {
    if (excluded.has(resolve(path))) return;
    const stat = lstatSync(path), limit = inPackages ? PACKAGES : OWN, count = inPackages ? installed : own;
    if (inPackages && stat.isSymbolicLink()) return;
    if (stat.isSymbolicLink() || depth > limit.depth) throw new Error("Link o annidamento plugin non supportati");
    if (!stat.isDirectory() && (!stat.isFile() || ++count.files > limit.files || (count.bytes += stat.size) > limit.bytes))
      throw new Error(inPackages ? "node_modules troppo grande: lascia solo i pacchetti che servono al plugin (npm install --omit=dev)" : "Plugin troppo grande o file non supportato");
    visit(path, relative(root, path), stat.mode & 0o777, stat.isDirectory());
    if (stat.isDirectory()) for (const name of readdirSync(path).sort()) {
      const enters = inPackages || name === "node_modules";
      if (name !== ".git" && (!enters || packages && !PACKAGE_LEFTOVERS.has(name))) scan(join(path, name), depth + 1, enters);
    }
  };
  scan(root, 0, false);
}
export function copyPluginDirectory(source: string, target: string, excludedPaths: readonly string[] = [], packages = true): void {
  walk(source, (path, relative, mode, directory) => { const to = join(target, relative);
    if (directory) mkdirSync(to, { recursive: true, mode: 0o700 }); else { copyFileSync(path, to); chmodSync(to, mode); }
  }, new Set(excludedPaths.map(path => resolve(path))), packages);
}
export function pluginDigest(root: string, excludedPaths: readonly string[] = []): string {
  const digest = createHash("sha256");
  walk(root, (path, relative, mode, directory) => { if (!directory) { digest.update(JSON.stringify([relative, mode])); digest.update(readFileSync(path)); } }, new Set(excludedPaths.map(path => resolve(path))));
  return digest.digest("hex");
}
