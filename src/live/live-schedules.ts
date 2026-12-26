import { errorText } from "../core/values.js";
import { randomUUID } from "node:crypto";
import type { CommandWorkflow } from "../core/command-workflows.js";
import { checkSchedule, type ScheduledDelivery, type ScheduledPrompt } from "../core/scheduled-prompts.js";
import { unattendedProblem } from "../core/scheduled-workflow.js";

const KEEP_ENDED_MS = 7 * 86_400_000;
const ANSWER_MS = 5 * 60_000;
const POLL_MS = 250;
const MAX_ID = 300;

export type LiveScheduleStatus = "active" | "stopped" | "expired" | "done";
export type LiveScheduleAction = "create" | "update" | "cancel" | "retry";
export type LiveScheduleRequestState = "waiting" | "asking" | "done" | "refused" | "failed" | "unanswered";

export interface LiveScheduleRun {
  readonly id: string;
  readonly state: ScheduledDelivery["state"];
  readonly due_at: number;
  readonly error?: string;
}

export interface LiveSchedule {
  readonly id: string;
  readonly kind: "prompt" | "workflow";
  readonly text: string;
  readonly status: LiveScheduleStatus;
  readonly every_seconds?: number;
  readonly cron?: string;
  readonly time_zone: string;
  readonly next_at?: number;
  readonly expires_at: number;
  readonly last?: LiveScheduleRun;
  readonly retry?: string;
}

export interface LiveScheduleWorkflow {
  readonly name: string;
  readonly description: string;
  readonly inputs: readonly { readonly name: string; readonly description?: string; readonly default?: string; readonly required: boolean }[];
}

export interface LiveScheduleRequest {
  readonly id: string;
  readonly action: LiveScheduleAction;
  readonly state: LiveScheduleRequestState;
  readonly error?: string;
}

export interface LiveSchedules {
  readonly schedules: readonly LiveSchedule[];
  readonly workflows: readonly LiveScheduleWorkflow[];
  readonly request?: LiveScheduleRequest;
}

export interface LiveScheduleJob {
  readonly tab: string;
  readonly sessionId: string;
  readonly action: LiveScheduleAction;
  readonly input: Readonly<Record<string, unknown>>;
}

export type LiveScheduleOutcome = { readonly state: "done" | "refused" | "interrupted" } | { readonly state: "failed"; readonly error: string };

function statusOf(task: ScheduledPrompt, now: number): LiveScheduleStatus | undefined {
  if (task.cancelled) return undefined;
  if (!task.active && !task.stopped && !task.cron && !task.everySeconds && task.lastAt) return task.lastAt > now - KEEP_ENDED_MS ? "done" : undefined;
  if (task.expiresAt <= now) return task.expiresAt > now - KEEP_ENDED_MS ? "expired" : undefined;
  if (task.stopped) return "stopped";
  return task.active ? "active" : undefined;
}

export function scheduleViews(tasks: readonly ScheduledPrompt[], deliveries: readonly ScheduledDelivery[], now = Date.now()): readonly LiveSchedule[] {
  return tasks.flatMap(task => {
    const status = statusOf(task, now);
    if (!status) return [];
    const last = deliveries.findLast(item => item.task.id === task.id);
    return [{
      id: task.id, kind: task.workflow ? "workflow" as const : "prompt" as const, text: task.workflow?.name ?? task.prompt, status,
      ...(task.everySeconds ? { every_seconds: task.everySeconds } : {}), ...(task.cron ? { cron: task.cron } : {}),
      time_zone: task.timeZone, ...(status === "active" ? { next_at: task.nextAt } : {}), expires_at: task.expiresAt,
      ...(last ? { last: { id: last.id, state: last.state, due_at: last.task.nextAt, ...(last.error ? { error: last.error } : {}) } } : {}),
      ...(last?.state === "failed" && last.task.expiresAt > now && status !== "stopped" ? { retry: last.id } : {}),
    }];
  });
}

export function schedulableWorkflows(workflows: readonly CommandWorkflow[]): readonly LiveScheduleWorkflow[] {
  return workflows.filter(workflow => !unattendedProblem(workflow)).map(workflow => ({
    name: workflow.name, description: workflow.description,
    inputs: (workflow.inputs ?? []).map(input => ({ name: input.name, ...(input.description ? { description: input.description } : {}),
      ...(input.default !== undefined ? { default: input.default } : {}), required: input.required !== false && input.default === undefined })),
  }));
}

function shortText(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_ID) throw new Error(`invalid ${name}`);
  return value.trim();
}

function timing(params: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const given = ["every_seconds", "cron", "at"].filter(key => params[key] !== undefined);
  if (given.length > 1) throw new Error("only one of every_seconds, cron, at");
  const key = given[0];
  if (!key) return {};
  const value = params[key];
  if (key === "every_seconds") {
    if (typeof value !== "number") throw new Error("invalid every_seconds");
    return { every_seconds: value };
  }
  return { [key]: shortText(value, key) };
}

function workflowInputs(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid inputs");
  const entries = Object.entries(value);
  if (entries.some(([, entry]) => typeof entry !== "string")) throw new Error("invalid inputs");
  return Object.fromEntries(entries) as Record<string, string>;
}

export function scheduleRequestInput(params: Readonly<Record<string, unknown>>, now = Date.now()): { readonly action: LiveScheduleAction; readonly input: Readonly<Record<string, unknown>> } {
  const action = params["action"];
  if (action === "cancel" || action === "retry") return { action, input: { action, id: shortText(params["id"], "id") } };
  if (action !== "create" && action !== "update") throw new Error("invalid action");
  const when = timing(params), prompt = params["prompt"];
  if (prompt !== undefined && typeof prompt !== "string") throw new Error("invalid prompt");
  const text = prompt === undefined ? {} : { prompt };
  if (action === "update") {
    const input = { action, id: shortText(params["id"], "id"), ...text, ...when };
    checkSchedule(input, now);
    return { action, input };
  }
  if (!Object.keys(when).length) throw new Error("every_seconds, cron or at required");
  if ((prompt === undefined) === (params["workflow"] === undefined)) throw new Error("prompt or workflow required");
  const input = prompt !== undefined ? { action, ...text, ...when }
    : { action, workflow: shortText(params["workflow"], "workflow"), inputs: workflowInputs(params["inputs"]), ...when };
  checkSchedule(input, now);
  return { action, input };
}

export interface LiveScheduleQueueOptions {
  readonly free: () => boolean;
  readonly interrupted: () => boolean;
  readonly run: (job: LiveScheduleJob, signal: AbortSignal) => Promise<LiveScheduleOutcome>;
  readonly answerMs?: number;
  readonly pollMs?: number;
}

export class LiveScheduleQueue {
  private pending?: LiveScheduleRequest;
  private readonly latest = new Map<string, LiveScheduleRequest>();

  constructor(private readonly options: LiveScheduleQueueOptions) {}

  request(sessionId: string): LiveScheduleRequest | undefined { return this.latest.get(sessionId); }

  submit(job: LiveScheduleJob): LiveScheduleRequest {
    if (this.pending) throw new Error("schedule request pending");
    const request: LiveScheduleRequest = { id: randomUUID(), action: job.action, state: "waiting" };
    this.pending = request;
    this.latest.set(job.sessionId, request);
    void this.drive(job, request).then(outcome => this.finish(job, request, outcome),
      (error: unknown) => this.finish(job, request, { state: "failed", error: errorText(error) }));
    return request;
  }

  private finish(job: LiveScheduleJob, request: LiveScheduleRequest, outcome: Pick<LiveScheduleRequest, "state" | "error">): void {
    this.pending = undefined;
    this.latest.set(job.sessionId, { ...request, ...outcome });
  }

  private async drive(job: LiveScheduleJob, request: LiveScheduleRequest): Promise<Pick<LiveScheduleRequest, "state" | "error">> {
    const deadline = Date.now() + (this.options.answerMs ?? ANSWER_MS), pollMs = this.options.pollMs ?? POLL_MS;
    while (Date.now() < deadline) {
      if (this.options.free()) {
        this.latest.set(job.sessionId, { ...request, state: "asking" });
        const question = new AbortController();
        const watch = setInterval(() => { if (Date.now() >= deadline || this.options.interrupted()) question.abort(); }, pollMs);
        watch.unref();
        try {
          const outcome = await this.options.run(job, question.signal);
          if (outcome.state !== "interrupted") return outcome.state === "failed" ? { state: "failed", error: outcome.error } : { state: outcome.state };
        } finally { clearInterval(watch); }
        this.latest.set(job.sessionId, request);
      }
      await new Promise<void>(resolve => { setTimeout(resolve, pollMs).unref(); });
    }
    return { state: "unanswered" };
  }
}
