import { createHash } from "node:crypto";
import type { CommandWorkflow } from "./command-workflows.js";

export const DEFAULT_WORKFLOW_MINUTES = 10;
export const MAX_WORKFLOW_MINUTES = 60;

export interface ScheduledWorkflow {
  readonly name: string;
  readonly fingerprint: string;
  readonly inputs: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly maxMinutes: number;
}

export function workflowFingerprint(workflow: CommandWorkflow): string {
  const { name, inputs, steps, output } = workflow;
  return createHash("sha256").update(JSON.stringify({ name, inputs: inputs ?? [], steps, output: output ?? "" })).digest("hex");
}

export function unattendedProblem(workflow: CommandWorkflow): string | undefined {
  const refused = workflow.steps.find((step) => step.run === undefined || step.vault_env !== undefined);
  if (!refused) return undefined;
  const reason = refused.prompt !== undefined ? "chiama il modello" : refused.tool !== undefined ? "usa uno strumento di Talos" : "usa un segreto del vault";
  return `Il workflow ${workflow.name} non puo' partire da solo: il passo "${refused.name}" ${reason}. A orario partono solo i comandi.`;
}

export function workflowMinutes(value: unknown): number {
  const minutes = value === undefined ? DEFAULT_WORKFLOW_MINUTES : Number(value);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_WORKFLOW_MINUTES) throw new Error(`max_minutes: intero da 1 a ${MAX_WORKFLOW_MINUTES}`);
  return minutes;
}
