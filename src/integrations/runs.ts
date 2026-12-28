import { randomUUID } from "node:crypto";
import { IntegrationError, shortText } from "./definition.js";

export const STEP_STATES = ["running", "waiting", "completed", "failed"] as const;
export const RUN_ENDINGS = ["completed", "failed", "stopped", "waiting"] as const;
export type StepState = typeof STEP_STATES[number];
export type RunEnding = typeof RUN_ENDINGS[number];
export type RunState = "running" | "interrupted" | RunEnding;

export interface StepUsage { readonly requests: number; readonly inputTokens: number; readonly outputTokens: number; readonly costUsd: number }
export interface IntegrationStep {
  readonly id: string;
  readonly node: string;
  readonly state: StepState;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly sessionId?: string;
  readonly usage?: StepUsage;
  readonly error?: string;
}
export interface IntegrationRun {
  readonly id: string;
  readonly integration: string;
  readonly state: RunState;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly automationFlow?: string;
  readonly pid: number;
  readonly steps: readonly IntegrationStep[];
}
export interface StepUpdate {
  readonly step?: string;
  readonly node: string;
  readonly state: StepState;
  readonly sessionId?: string;
  readonly usage?: StepUsage;
  readonly error?: string;
}

const MAX_STEPS = 5000, ERROR_TEXT = 500, RUN_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function runId(value: unknown): string {
  if (typeof value !== "string" || !RUN_ID.test(value)) throw new IntegrationError("id dell'esecuzione non valido");
  return value;
}

export const newRunId = (now = Date.now()): string => `${now.toString(36)}-${randomUUID().slice(0, 8)}`;

export const errorLine = (text: string): string => text.replace(/\p{Cc}+/gu, " ").trim().slice(0, ERROR_TEXT) || "errore";

export function withStep(run: IntegrationRun, update: StepUpdate, now = Date.now()): { readonly run: IntegrationRun; readonly step: IntegrationStep } {
  if (run.state !== "running") throw new IntegrationError("l'esecuzione e' gia' chiusa");
  const ended = update.state === "completed" || update.state === "failed";
  const previous = update.step === undefined ? undefined : run.steps.find(step => step.id === update.step);
  if (update.step !== undefined && previous?.node !== update.node) throw new IntegrationError("passo sconosciuto in questa esecuzione");
  if (previous?.endedAt !== undefined) throw new IntegrationError("il passo e' gia' concluso");
  if (!previous && run.steps.length >= MAX_STEPS) throw new IntegrationError(`troppi passi in una sola esecuzione: al massimo ${MAX_STEPS}`);
  const step: IntegrationStep = {
    ...(previous ?? { id: randomUUID().slice(0, 12), node: shortText(update.node, "node"), startedAt: now }),
    state: update.state,
    ...(ended ? { endedAt: now } : {}),
    ...(update.sessionId ? { sessionId: update.sessionId } : {}),
    ...(update.usage ? { usage: update.usage } : {}),
    ...(update.error ? { error: errorLine(update.error) } : {}),
  };
  return { step, run: { ...run, steps: previous ? run.steps.map(item => item.id === step.id ? step : item) : [...run.steps, step] } };
}

export function runUsage(run: Pick<IntegrationRun, "steps">): StepUsage {
  return run.steps.reduce<StepUsage>((total, { usage }) => usage ? {
    requests: total.requests + usage.requests, inputTokens: total.inputTokens + usage.inputTokens,
    outputTokens: total.outputTokens + usage.outputTokens, costUsd: total.costUsd + usage.costUsd,
  } : total, { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
}
