import type { Harness } from "../core/bootstrap.js";
import type { AgentEvent, EventSink, SpawnKingdom } from "../core/types.js";
import type { runKingdomForHost } from "../gobidgroup/kingdom-run.js";
import type { ChatConfirm } from "./parallel-chats.js";

export interface ChatTeamOptions {
  readonly harness: Harness;
  readonly turn: AbortSignal;
  readonly life: AbortSignal;
  readonly sink: EventSink;
  readonly confirm: ChatConfirm;
  readonly onWorkerEvent?: (actor: string, event: AgentEvent) => void;
  readonly run?: typeof runKingdomForHost;
}

export function chatTeamSpawner(o: ChatTeamOptions): SpawnKingdom {
  const spawn: SpawnKingdom = async (castles, options) => {
    const run = o.run ?? (await import("../gobidgroup/kingdom-run.js")).runKingdomForHost;
    return run({
      harness: o.harness, castles, sink: o.sink, confirm: o.confirm, env: o.harness.env, retainSessions: "queued",
      signal: options?.notify ? o.life : AbortSignal.any([options?.signal ?? o.turn, o.life]),
      ...(o.onWorkerEvent ? { onWorkerEvent: o.onWorkerEvent } : {}),
      ...(options?.detach ? { detach: true } : {}),
      ...(options?.notify ? { notify: true } : {}),
      ...(options?.baseBranch ? { baseBranch: options.baseBranch } : {}),
      ...(options?.kingdomId ? { kingdomId: options.kingdomId, resume: true } : {}),
      ...(options?.resumeSessions ? { resumeSessions: options.resumeSessions } : {}),
    });
  };
  return Object.assign(spawn, { supportsStarted: true });
}
