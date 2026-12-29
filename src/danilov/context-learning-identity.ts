import { basename } from "node:path";
import { contextProjectKey } from "./context-fabric.js";

export function contextLearningIdentity(cwd: string, env: NodeJS.ProcessEnv = process.env): { storeId: string; scope: string } {
  return {
    storeId: "project-" + contextProjectKey(cwd),
    scope: env["TALOS_CTX_LEARN_SCOPE"]?.trim() || basename(cwd) || "memory-os",
  };
}
