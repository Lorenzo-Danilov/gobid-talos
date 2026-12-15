import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";

const SETUP_VERSION = 1;
const setupFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "setup.json");

export function needsSetup(env: NodeJS.ProcessEnv, interactive: boolean): boolean {
  if (!interactive || env["TALOS_NO_ONBOARDING"] === "1"
    || env["TALOS_NO_GLOBAL_CONFIG"] === "1") return false;
  try { return readConfigObject(setupFile(env))["version"] !== SETUP_VERSION; } catch { return true; }
}

export function completeSetup(env: NodeJS.ProcessEnv, model: string): boolean {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") return false;
  try {
    mkdirSync(talosConfigDir(env), { recursive: true });
    updateConfigObject(setupFile(env), current => ({ ...current, version: SETUP_VERSION, model, completedAt: new Date().toISOString() }));
    return true;
  } catch { return false; }
}
