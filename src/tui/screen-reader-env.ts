import { readFileSync } from "node:fs";
import { join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";

export function screenReaderWanted(env: NodeJS.ProcessEnv): boolean {
  if (env["TALOS_SCREEN_READER"] === "1") return true;
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") return false;
  try { return (JSON.parse(readFileSync(join(talosConfigDir(env), "config.json"), "utf8")) as { ui?: { screenReader?: unknown } }).ui?.screenReader === true; }
  catch { return false; }
}
