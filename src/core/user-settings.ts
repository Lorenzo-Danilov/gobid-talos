import { statSync } from "node:fs";
import { readConfigObject } from "./config-storage.js";
import { globalConfigPath } from "./global-config-file.js";
import { oncePerPass } from "./read-pass.js";

interface Loaded { readonly version: string; readonly settings: Readonly<Record<string, unknown>> }
const NONE: Readonly<Record<string, unknown>> = {};
const loaded = new Map<string, Loaded>();

function fileVersion(path: string): string | undefined {
  const info = statSync(path, { throwIfNoEntry: false });
  return info && `${info.ino}:${info.size}:${info.mtimeMs}`;
}

export function userSettings(env: NodeJS.ProcessEnv): Readonly<Record<string, unknown>> {
  const path = globalConfigPath(env), version = path === null ? undefined : oncePerPass("settings:" + path, () => fileVersion(path));
  if (path === null || version === undefined) return NONE;
  const known = loaded.get(path);
  if (known?.version === version) return known.settings;
  const settings = readConfigObject(path);
  loaded.set(path, { version, settings });
  return settings;
}
