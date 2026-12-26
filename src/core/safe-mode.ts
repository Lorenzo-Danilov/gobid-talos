import { envSwitch } from "./saved-switch.js";

export const SAFE_MODE_NOTE = "Spento da --safe-mode";

export function safeMode(env: NodeJS.ProcessEnv | undefined): boolean {
  return envSwitch(env?.["TALOS_SAFE_MODE"]) === true;
}
