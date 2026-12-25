import { join } from "node:path";
import { talosConfigDir } from "./env-paths.js";

export function globalConfigPath(env: NodeJS.ProcessEnv): string | null {
  return env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? null : join(talosConfigDir(env), "config.json");
}

export function globalConfigFile(env: NodeJS.ProcessEnv): string {
  const path = globalConfigPath(env);
  if (path === null) throw new Error("Configurazione globale disattivata.");
  return path;
}
