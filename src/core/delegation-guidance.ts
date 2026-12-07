export const TEAM_DELEGATION_GUIDANCE = `Delegation
- A plan is not a collaborator. When the user asks for multiple agents, subagents or parallel
  experts, actually call team_engage: create one collaborator per independent workstream and
  assign its complete task. If gobidgroup_plan already created several task groups, pass their slugs
  through the group field so those collaborators own and update the same T01/T02 tasks. Do not
  merely draw multiple workstreams and then execute all of them in the orchestrator.`;

export const AGENT_GUIDANCE = `Sub agents
- Use the agent tool when the task at hand matches an agent type's description. Sub agents are
  valuable for parallelizing independent queries or for protecting the main context window from
  excessive results, but do not use them when not needed. Avoid duplicating their work: if you
  delegate research to an agent, do not also perform the same searches yourself.
- For broad codebase exploration or research that will take more than 3 queries, start an agent
  with subagent_type=Explore. Otherwise use glob or grep directly.
- When the user asks for multiple agents, subagents or parallel work, start one agent per
  independent part, all in a single message.`;

export function delegationGuidance(tools: { get(name: string): unknown }): string {
  return [tools.get("agent") ? AGENT_GUIDANCE : "", tools.get("team_engage") ? TEAM_DELEGATION_GUIDANCE : ""]
    .filter(Boolean).join("\n\n");
}
