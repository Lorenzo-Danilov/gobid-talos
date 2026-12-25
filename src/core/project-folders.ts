import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { defaultSessionDir, projectStateDir, talosConfigDir } from "./env-paths.js";
import { readTrustStore } from "./trust.js";
import { recordOrEmpty } from "./values.js";

const folderIndexFile = (env: NodeJS.ProcessEnv): string => join(resolve(talosConfigDir(env)), "project-folders.json");

function savedFolders(value: unknown): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(recordOrEmpty(value)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

export function rememberProjectFolder(config: { readonly cwd: string; readonly sessionDir: string }, env: NodeJS.ProcessEnv): void {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1" || resolve(config.sessionDir) !== defaultSessionDir(config.cwd, env)) return;
  try {
    const project = projectStateDir(config.cwd, env), name = basename(project), folder = realpathSync.native(config.cwd), file = folderIndexFile(env);
    if (savedFolders(readConfigObject(file)["folders"])[name] === folder) return;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    updateConfigObject(file, current => {
      const kept = Object.entries(savedFolders(current["folders"])).filter(([known]) => existsSync(join(dirname(project), known)));
      return { version: 1, folders: { ...Object.fromEntries(kept), [name]: folder } };
    });
  } catch { }
}

export function knownProjectFolders(env: NodeJS.ProcessEnv): ReadonlyMap<string, string> {
  const trusted = Object.keys(readTrustStore(env)).map(folder => [basename(projectStateDir(folder, env)), folder] as const);
  let saved: Readonly<Record<string, string>> = {};
  try { saved = savedFolders(readConfigObject(folderIndexFile(env))["folders"]); } catch { }
  return new Map([...trusted, ...Object.entries(saved)]);
}
