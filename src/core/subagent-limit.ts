import { totalmem } from "node:os";

const LOW_MEMORY_BYTES = 4 * 1024 ** 3;

export function maxConcurrentSubagents(env: NodeJS.ProcessEnv, memory = totalmem()): number {
  const configured = Number(env["TALOS_MAX_CONCURRENT_SUBAGENTS"]);
  if (Number.isInteger(configured) && configured >= 1 && configured <= 256) return configured;
  return memory <= LOW_MEMORY_BYTES ? 32 : 64;
}

export function activeSubagents(teams: readonly { readonly members: readonly { readonly status?: string }[] }[]): number {
  return teams.reduce((count, team) => count + team.members.filter(member => member.status === "queued" || member.status === "running").length, 0);
}

export function subagentLimitError(active: number, limit: number): string | undefined {
  return active >= limit ? `Limite di ${limit} sub agent attivi insieme raggiunto (${active} in corso). Aspetta che uno finisca o fermane uno con agent_stop; il limite si cambia con TALOS_MAX_CONCURRENT_SUBAGENTS.` : undefined;
}
