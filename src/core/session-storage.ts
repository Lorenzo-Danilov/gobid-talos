import { cpSync, existsSync, lstatSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { isInside } from "./path-inside.js";
import { defaultSessionDir } from "./env-paths.js";
import { withLockSync } from "../gobidgroup/file-lock.js";

export function prepareSessionStorage(
  config: { readonly cwd: string; readonly sessionDir: string },
  env: NodeJS.ProcessEnv,
): void {
  const destination = defaultSessionDir(config.cwd, env);
  if (resolve(config.sessionDir) !== destination) return;
  const legacy = join(config.cwd, ".talos", "sessions");
  const marker = join(destination, ".legacy-import.json");
  if (!existsSync(legacy) || existsSync(marker)) return;
  if (lstatSync(join(config.cwd, ".talos")).isSymbolicLink()
    || lstatSync(legacy).isSymbolicLink() || !lstatSync(legacy).isDirectory()) return;
  if (isInside(legacy, destination)) {
    throw new Error("TALOS_CONFIG_DIR non puo' collocare le sessioni dentro lo store storico");
  }

  withLockSync(marker, () => {
    if (existsSync(marker)) return;
    cpSync(legacy, destination, {
      recursive: true,
      force: false,
      preserveTimestamps: true,
      filter: (source, target) => {
        const name = basename(source);
        if (name.endsWith(".lock") || name.endsWith(".tmp") || name === ".legacy-import.json") return false;
        const stat = lstatSync(source);
        if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) return false;
        if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
          throw new Error(`Importazione sessioni: destinazione simbolica non ammessa: ${target}`);
        }
        return true;
      },
    });
    writeFileSync(marker, JSON.stringify({ version: 1, source: legacy, importedAt: Date.now() }), { mode: 0o600 });
  }, { staleMs: 300_000, timeoutMs: 30_000 });
}
