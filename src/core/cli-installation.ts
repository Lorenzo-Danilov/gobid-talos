import { existsSync, lstatSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isTalosPackage, modulesFolder, TALOS_PACKAGE, type TalosPackageName } from "./package-names.js";

export function installationPrefix(value: string): string {
  const prefix = resolve(value);
  if (/[\x00-\x1f\x7f]/.test(prefix) || prefix.includes(process.platform === "win32" ? ";" : ":")) {
    throw new Error("The installation directory cannot be represented safely in PATH.");
  }
  return prefix;
}

export function windowsCliShim(name: TalosPackageName = TALOS_PACKAGE): string {
  return `@echo off\r\n"%~dp0.talos-runtime\\node.exe" "%~dp0node_modules\\${name.replace("/", "\\")}\\dist\\index.js" %*\r\n`;
}

export function finalizeCliInstallation(root: string, version: string): void {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (!isTalosPackage(pkg.name) || pkg.version !== version) throw new Error("Installed Talos version differs from the requested release.");
  if (process.platform !== "win32") return;
  const name: TalosPackageName = pkg.name, modules = modulesFolder(root, name);
  if (!modules) return;
  const prefix = dirname(modules);
  const belongsToTalos = (file: string): boolean => {
    if (!existsSync(file)) return false;
    const info = lstatSync(file);
    return info.isFile() && !info.isSymbolicLink() && info.size < 16_384
      && /node_modules[\\/](?:gobidgroup-talos|@vascend[\\/]talos)[\\/]dist[\\/]index\.js/i.test(readFileSync(file, "utf8"));
  };
  for (const alias of ["talos"]) {
    const cmd = join(prefix, `${alias}.cmd`);
    if (!belongsToTalos(cmd)) continue;
    if (!process.versions.bun) {
      const runtime = join(prefix, ".talos-runtime");
      if (existsSync(runtime)) {
        if (!lstatSync(runtime).isSymbolicLink()) throw new Error("The Talos runtime link is occupied by a regular directory.");
        if (realpathSync(runtime).toLowerCase() !== realpathSync(dirname(process.execPath)).toLowerCase()) unlinkSync(runtime);
      }
      if (!existsSync(runtime)) symlinkSync(dirname(process.execPath), runtime, "junction");
      writeFileSync(cmd, windowsCliShim(name));
    }
    const ps1 = join(prefix, `${alias}.ps1`);
    if (belongsToTalos(ps1)) unlinkSync(ps1);
  }
}
