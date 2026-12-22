import type { Harness } from "../core/bootstrap.js";
import { reviewContinuation } from "../core/continuation-review.js";
import type { Message } from "../core/types.js";
import type { UserInbox } from "../core/user-inbox.js";
import { buildCompletenessSteer, completenessEnabled, completenessRounds, judgeCompleteness } from "./completeness.js";
import { looksBigGoal } from "./kingdom.js";
import { reviewOptions, shouldReview } from "./reviewer.js";
import { buildValidationSteer, validateKingdom, type GobidGroupRuntime, type GobidGroupVerdict } from "./runtime.js";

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

  if (!work.goal || !completenessEnabled(env) || !looksBigGoal(work.goal)) return;
  for (let round = 0; round < completenessRounds(env) && !signal.aborted; round += 1) {
    reload();
    notify({ type: "goal_check", running: true });
    const verdict = await judgeCompleteness({ harness: work.harness, goal: work.goal, signal,
      evidence: `${completionEvidence(work.harness.session.history())}\n\nSTATO PIANO:\n${planDigest(plan)}` });
    notify({ type: "goal_check", running: false });
    if (verdict.uncertain) { notify({ type: "goal_uncertain", reason: verdict.reason || "evidenze insufficienti" }); return; }
    if (verdict.complete) return;
    if (!await mayContinue(work, `A completeness check suggests: ${verdict.missing.join("; ")}`)) return;
    notify({ type: "goal_incomplete", missing: verdict.missing });
    if (!await work.resume(buildCompletenessSteer(work.goal, verdict.missing))) return;
  }
}
