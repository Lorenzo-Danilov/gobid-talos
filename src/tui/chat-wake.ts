import type { Harness } from "../core/bootstrap.js";
import { runtimeEvents } from "../core/runtime-events.js";
import { watchTeamMailbox } from "../core/team-mailbox-watch.js";
import { watchWorkspaceInbox } from "../core/workspace-inbox-watch.js";

export interface ChatWakeOptions {
  readonly harness: Harness;
  readonly busy: () => boolean;
  readonly wake: () => boolean;
  readonly intervalMs?: number;
}

export interface ChatWake {
  humanTurn(): void;
  dispose(): void;
}

const RETRY_MS = 500;

export function watchChatWork(o: ChatWakeOptions): ChatWake {
  const { harness } = o;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const schedule = (delay = 0): void => {
    if (disposed || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      runtimeEvents.wake(harness.session.id, o.wake);
      if (runtimeEvents.has(harness.session.id)) schedule(o.intervalMs ?? RETRY_MS);
    }, delay);
    timer.unref();
  };
  const unsubscribe = runtimeEvents.subscribe(event => { if (event.sessionId === harness.session.id) schedule(); });
  const stopMailbox = watchTeamMailbox(() => ({ session: harness.session, directory: harness.config.sessionDir, env: harness.env }), o.intervalMs);
  const inbox = watchWorkspaceInbox({
    channel: () => harness.workspaceSession, busy: o.busy, wake: o.wake, wakeNotification: o.wake,
    ...(o.intervalMs === undefined ? {} : { intervalMs: o.intervalMs }),
  });
  return {
    humanTurn: () => inbox.humanTurn(),
    dispose: () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      unsubscribe(); stopMailbox(); inbox.dispose();
    },
  };
}
