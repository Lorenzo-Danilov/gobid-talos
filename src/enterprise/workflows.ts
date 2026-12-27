import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { homeDirFromEnv } from "../core/env-paths.js";
import { CommandWorkflowStore, toolStepText, type CommandWorkflow, type CommandWorkflowRun, type WorkflowStep } from "../core/command-workflows.js";
import { readTrustStore, savedDecision } from "../core/trust.js";
import { skillFolder, type SkillFolder } from "../skills/skill-folder.js";
import { discoverSkills } from "../skills/skills.js";
import { withoutSecrets } from "./hidden-values.js";
import { optionalText, type OperationInput, type Operations } from "./operation.js";
import { projectOf, projects } from "./projects.js";

export interface ShownWorkflow {
  readonly name: string; readonly description: string; readonly project?: string; readonly folder?: string; readonly skill?: string; readonly updatedAt: string;
  readonly inputs: readonly { readonly name: string; readonly description?: string; readonly default?: string }[];
  readonly steps: readonly { readonly name: string; readonly kind: "run" | "prompt" | "tool"; readonly text: string }[];
  readonly last?: { readonly state: string; readonly startedAt: string; readonly endedAt?: string };
}
interface Listed { readonly workflows: readonly ShownWorkflow[]; readonly errors: readonly string[] }

function foldersIn(folder: string, env: NodeJS.ProcessEnv, projectTrusted: boolean): readonly SkillFolder[] {
  return discoverSkills(folder, { env, projectTrusted }).flatMap(skill => { const path = skillFolder(skill); return path ? [{ name: skill.name, path }] : []; });
}

function shownStep({ name, run, prompt, tool, args }: WorkflowStep): ShownWorkflow["steps"][number] {
  if (run !== undefined) return { name, kind: "run", text: run };
  return prompt !== undefined ? { name, kind: "prompt", text: prompt } : { name, kind: "tool", text: toolStepText(tool ?? "", args) };
}

function shown({ name, description, inputs = [], steps, updated_at }: CommandWorkflow, last: CommandWorkflowRun | undefined, from: Pick<ShownWorkflow, "project" | "folder" | "skill">): ShownWorkflow {
  return {
    name, description, ...from, updatedAt: updated_at, steps: steps.map(shownStep),
    inputs: inputs.map(input => ({ name: input.name, ...(input.description ? { description: input.description } : {}), ...(input.default !== undefined ? { default: input.default } : {}) })),
    ...(last ? { last: { state: last.state, startedAt: last.started_at, ...(last.ended_at ? { endedAt: last.ended_at } : {}) } } : {}),
  };
}

function listed(folder: string, env: NodeJS.ProcessEnv, folders: readonly SkillFolder[], project?: string): Listed {
  const store = new CommandWorkflowStore(folder, env, folders), { workflows, errors } = store.list(), runs = workflows.length ? store.runs() : [];
  return { errors, workflows: workflows.map(workflow => {
    const skill = store.skillOf(workflow.name);
    return shown(workflow, runs.find(run => run.workflow === workflow.name), { ...(project ? { project, folder } : {}), ...(skill ? { skill } : {}) });
  }) };
}

function listWorkflows(input: OperationInput, env: NodeJS.ProcessEnv): Listed {
  const one = optionalText(input, "project") !== undefined, home = homeDirFromEnv(env) || homedir(), trust = readTrustStore(env), personal = foldersIn(home, env, false), known = new Set(personal.map(({ path }) => path));
  const own = (one ? [projectOf(input, env)] : projects(env)).flatMap(({ id, folder }) => {
    if (!folder) return [];
    const trusted = existsSync(folder) && savedDecision(trust, folder) === "trust";
    return [listed(folder, env, trusted ? foldersIn(folder, env, true).filter(({ path }) => !known.has(path)) : [], id)];
  });
  const shared = one ? [] : listed(home, env, personal).workflows.filter(({ skill }) => skill);
  return withoutSecrets({ workflows: [...shared, ...own.flatMap(({ workflows }) => workflows)], errors: own.flatMap(({ errors }) => errors) });
}

export const workflowOperations: Operations = {
  "workflows.list": { write: false, about: "Workflow di /workflow con passi e ultima esecuzione; senza progetto quelli di tutti", fields: { project: "id da memory.projects, facoltativo" }, run: listWorkflows },
};
