import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const TALOS_PACKAGE = "opentalos";
export const FORMER_PACKAGE = "gobidgroup-talos";
export type TalosPackageName = typeof TALOS_PACKAGE | typeof FORMER_PACKAGE;

export function isTalosPackage(name: unknown): name is TalosPackageName {
  return name === TALOS_PACKAGE || name === FORMER_PACKAGE;
}

export function packageNameAt(root: string): TalosPackageName | null {
  try {
    const name = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown }).name;
    return isTalosPackage(name) ? name : null;
  } catch { return null; }
}

export function runningPackageName(): TalosPackageName {
  return packageNameAt(fileURLToPath(new URL("../../", import.meta.url))) ?? TALOS_PACKAGE;
}

export function packageFolder(modules: string, name: TalosPackageName): string {
  return join(modules, ...name.split("/"));
}

export function modulesFolder(root: string, name: TalosPackageName): string | null {
  const modules = name.split("/").reduce(folder => dirname(folder), root);
  return packageFolder(modules, name) === join(root).replace(/[\\/]+$/, "") && modules.split(/[\\/]/).pop() === "node_modules" ? modules : null;
}

export function archiveName(name: TalosPackageName, version: string): string {
  return `${name.replace("@", "").replace("/", "-")}-${version}.tgz`;
}

export function registryArchivePath(name: TalosPackageName, version: string): string {
  return `${name}/-/${name.split("/").pop()}-${version}.tgz`;
}
