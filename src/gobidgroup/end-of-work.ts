import type { Harness } from "../core/bootstrap.js";
import { reviewContinuation } from "../core/continuation-review.js";
import type { Message } from "../core/types.js";
import type { UserInbox } from "../core/user-inbox.js";
import { buildCompletenessSteer, completenessEnabled, completenessRounds, judgeCompleteness } from "./completeness.js";
import { looksBigGoal } from "./goal-size.js";
import { buildReopenSteer, objectiveRevisionEnabled } from "./objective-revision.js";
import { requirementsEnabled } from "./requirements.js";
import { reviewOptions, shouldReview } from "./reviewer.js";
import { buildValidationSteer, validateKingdom, type GobidGroupRuntime, type GobidGroupVerdict } from "./runtime.js";
import { blockingCriteria, reviseObjective, saveVision, settleCriteria, visionTouchedSince } from "./task-vision.js";
import type { Vision } from "./vision.js";

const MAX_WAKE = 2;

export type EndOfWorkNotice =
  | { readonly type: "stopped"; readonly reason: string; readonly unavailable: boolean }
  | { readonly type: "open_tasks"; readonly verdict: GobidGroupVerdict }
  | { readonly type: "goal_check"; readonly running: boolean }
  | { readonly type: "goal_uncertain"; readonly reason: string }
  | { readonly type: "goal_incomplete"; readonly missing: readonly string[] };

export interface EndOfWork {
  readonly harness: Harness;
  readonly plan: GobidGroupRuntime;
  readonly sessionId: string;
  readonly request: string;
  readonly goal?: string;
  readonly startedAt?: number;
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  readonly inbox?: UserInbox;
  readonly resume: (prompt: string) => Promise<boolean>;
  readonly reorganize?: () => Promise<void>;
  readonly notify: (notice: EndOfWorkNotice) => void;
}

export function completionEvidence(history: readonly Message[]): string {
  return history.slice(-24).flatMap(message => message.content.flatMap(part => {
    if (part.type === "tool_call") return [`TOOL ${part.name} input=${JSON.stringify(part.input).slice(0, 1_500)}`];
    if (part.type === "tool_result") return [`TOOL_RESULT ${part.callId} ${part.isError ? "ERROR" : "OK"}: ${part.output.slice(0, 2_500)}`];
    if (part.type === "text" && message.role === "assistant") return [`ASSISTANT: ${part.text.slice(0, 2_000)}`];
    return [];
  })).join("\n").slice(-16_000);
}

function planDigest(plan: GobidGroupRuntime): string {
  return plan.state().kingdom.castles.map(castle => `${castle.title}: ${castle.tasks
    .map(task => `${task.id} [${task.status}] ${task.title}${task.evidence?.length ? ` evidence=${task.evidence.join(" | ")}` : ""}`)
    .join("; ")}`).join("\n");
}

function agreedVision(work: EndOfWork): Vision | undefined {
  if (work.startedAt === undefined || !requirementsEnabled(work.env) || !objectiveRevisionEnabled(work.env)) return undefined;
  return visionTouchedSince(work.harness.config.sessionDir, work.sessionId, work.startedAt);
}

async function mayContinue(work: EndOfWork, trigger: string): Promise<boolean> {
  const { harness } = work;
  const resolved = harness.providers.resolve(harness.config.model);
  if (!resolved) return false;
  const openTasks = work.plan.state().kingdom.castles.flatMap(castle => castle.tasks.map(task => ({ ref: task.id, title: task.title, status: task.status })));
  const decision = await reviewContinuation({ provider: resolved.provider, model: resolved.modelId, sessionId: work.sessionId,
    userRequest: work.request, history: harness.session.history(), openTasks, trigger, signal: work.signal,
    ...(work.inbox ? { inbox: work.inbox } : {}) });
  if (decision?.decision === "continue") return true;
  if (decision) work.notify({ type: "stopped", reason: decision.reason, unavailable: decision.decision === "unavailable" });
  return false;
}

export async function finishOpenWork(work: EndOfWork): Promise<void> {
  const { env, signal, plan, notify } = work;
  const reload = (): void => { plan.loadPlan(work.harness.config.sessionDir, work.sessionId); };
  if (signal.aborted) return;

  reload();
  const review = reviewOptions(env);
  if (work.reorganize && review.enabled && shouldReview(plan.state(), review.minRooms)) {
    if (!await mayContinue(work, "Review and reorganize unfinished tasks after the assistant finished.")) return;
    await work.reorganize();
  }

  for (let wake = 0; wake < MAX_WAKE && !signal.aborted; wake += 1) {
    reload();
    const verdict = validateKingdom(plan.state());
    if (verdict.ok || verdict.pending.length === 0) break;
    if (!await mayContinue(work, "The host found unfinished plan tasks after the assistant finished.")) return;
    notify({ type: "open_tasks", verdict });
    if (!await work.resume(buildValidationSteer(verdict))) return;
  }

  if (!completenessEnabled(env)) return;
  const agreed = agreedVision(work), big = Boolean(work.goal && looksBigGoal(work.goal));
  const goal = agreed ? work.goal ?? agreed.goal : work.goal;
  if (!goal || !big && !(agreed && blockingCriteria(agreed).length)) return;
  for (let round = 0; round < completenessRounds(env) && !signal.aborted; round += 1) {
    reload();
    const vision = agreedVision(work);
    notify({ type: "goal_check", running: true });
    const verdict = await judgeCompleteness({ harness: work.harness, goal, signal, ...(vision ? { vision } : {}),
      evidence: `${completionEvidence(work.harness.session.history())}\n\nSTATO PIANO:\n${planDigest(plan)}` });
    notify({ type: "goal_check", running: false });
    if (verdict.uncertain) { notify({ type: "goal_uncertain", reason: verdict.reason || "evidenze insufficienti" }); return; }
    const proven = vision && verdict.met?.length ? saveVision(work.harness.config.sessionDir, work.sessionId, settleCriteria(vision, verdict.met)) : vision;
    const revision = proven && reviseObjective(proven, verdict.missing);
    if (revision ? revision.complete : verdict.complete) return;
    const missing = revision ? revision.residuals.map(residual => residual.text) : verdict.missing;
    if (!await mayContinue(work, `A completeness check suggests: ${missing.join("; ")}`)) return;
    notify({ type: "goal_incomplete", missing });
    if (!await work.resume(revision ? buildReopenSteer(goal, revision) : buildCompletenessSteer(goal, missing))) return;
  }
}
