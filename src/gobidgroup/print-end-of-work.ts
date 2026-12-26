import type { Harness } from "../core/bootstrap.js";
import { finishOpenWork, type EndOfWorkNotice } from "./end-of-work.js";
import { GobidGroupRuntime } from "./runtime.js";

function noticeLine(notice: EndOfWorkNotice): string | undefined {
  switch (notice.type) {
    case "stopped": return notice.reason;
    case "open_tasks": return `attivita da completare: ${notice.verdict.pending.join(", ")} (${notice.verdict.done}/${notice.verdict.total}), riprendo il lavoro`;
    case "goal_uncertain": return `completezza non verificabile: ${notice.reason}`;
    case "goal_incomplete": return `obiettivo non completo, continuo: ${notice.missing.join("; ")}`;
    default: return undefined;
  }
}

export async function finishPrintedWork(options: {
  readonly harness: Harness;
  readonly prompt: string;
  readonly startedAt?: number;
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  readonly resume: (steer: string) => Promise<boolean>;
  readonly write: (line: string) => void;
}): Promise<void> {
  const { harness, prompt, env, signal, resume, write } = options;
  await finishOpenWork({ harness, plan: new GobidGroupRuntime(harness.config.cwd, "sticky"), sessionId: harness.session.id,
    request: prompt, goal: prompt, ...(options.startedAt === undefined ? {} : { startedAt: options.startedAt }), env, signal, resume, notify: notice => { const line = noticeLine(notice); if (line) write(line); } });
}
