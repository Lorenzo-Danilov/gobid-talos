import type { SpawnAgentToolPolicy } from "../core/types.js";

export const WORKER_PROTOCOL_TOOLS: readonly string[] = [
  "danilov_status", "danilov_mark", "danilov_note", "danilov_addtasks",
  "team_say", "team_inbox", "team_wait", "team_report", "output_page",
];

export function workerStepCap(env: NodeJS.ProcessEnv | undefined): number {
  const n = Number((env ?? process.env)["TALOS_KINGDOM_MAX_STEPS"]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 300;
}

export function workerToolScope(policy: SpawnAgentToolPolicy | undefined): SpawnAgentToolPolicy | undefined {
  if (!policy?.allow?.length) return policy;
  return { ...policy, allow: [...new Set([...policy.allow, ...WORKER_PROTOCOL_TOOLS])] };
}
