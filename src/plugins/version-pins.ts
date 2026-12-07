import { existsSync } from "node:fs";
import { join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { object, pluginName } from "./paths.js";
const index = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "plugin-scope-files.json");
export function rememberPluginScopeFiles(env: NodeJS.ProcessEnv, files: readonly string[]): void {
  const previous = readConfigObject(index(env));
  if (files.every(file => Object.hasOwn(previous, file))) return;
  updateConfigObject(index(env), current => ({ ...current, ...Object.fromEntries(files.map(file => [file, true])) }));
}
export function pinnedPluginVersions(env: NodeJS.ProcessEnv, onlyName?: string): readonly { name: string; digest: string; file: string }[] {
  const pins: { name: string; digest: string; file: string }[] = [];
  for (const file of Object.keys(readConfigObject(index(env)))) {
    if (!existsSync(file)) continue;
    for (const [name, value] of Object.entries(object(readConfigObject(file)["plugins"]))) {
      if (onlyName && name !== onlyName) continue;
      pluginName(name); const row = object(value);
      if (row["pinnedDigest"] !== undefined) {
        if (typeof row["pinnedDigest"] !== "string" || !/^[a-f0-9]{64}$/.test(row["pinnedDigest"])) throw new Error("Pin plugin non valido: conserva la cache finché il file non viene corretto");
        pins.push({ name, digest: row["pinnedDigest"], file });
      }
    }
  }
  return pins;
}
