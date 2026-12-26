import { envSwitch } from "./saved-switch.js";

export function offlineMode(env: NodeJS.ProcessEnv): boolean {
  return envSwitch(env["TALOS_OFFLINE"]) === true;
}
