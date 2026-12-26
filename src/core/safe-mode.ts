import { envSwitch } from "./saved-switch.js";


export function safeMode(env: NodeJS.ProcessEnv | undefined): boolean {
  return envSwitch(env?.["TALOS_SAFE_MODE"]) === true;
}
