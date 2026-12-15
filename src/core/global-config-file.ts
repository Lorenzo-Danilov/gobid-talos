import { join } from "node:path";
import { talosConfigDir } from "./env-paths.js";

export function globalConfigFile(env: NodeJS.ProcessEnv): string {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Configurazione globale disattivata.");
  return join(talosConfigDir(env), "config.json");
}
