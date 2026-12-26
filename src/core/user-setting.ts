import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { globalConfigFile, globalConfigPath } from "./global-config-file.js";

export function userSettings(env: NodeJS.ProcessEnv): Readonly<Record<string, unknown>> {
  const path = globalConfigPath(env);
  try { return path === null ? {} : readConfigObject(path); } catch { return {}; }
}

export function saveUserSetting(env: NodeJS.ProcessEnv, key: string, value: unknown): void {
  const path = globalConfigFile(env);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  updateConfigObject(path, current => {
    const { [key]: _previous, ...rest } = current;
    return value === undefined ? rest : { ...rest, [key]: value };
  });
}
