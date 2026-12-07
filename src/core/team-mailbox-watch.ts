import {TeamMailbox} from "./team-mailbox.js";
import {runtimeEvents} from "./runtime-events.js";
import type {Session} from "./session.js";

export function watchTeamMailbox(current: () => {session: Session; directory: string; env: NodeJS.ProcessEnv}, intervalMs = 2000): () => void {
  const initial = current();
  let owner: Session = initial.session;
  let mailbox = new TeamMailbox(owner, initial.directory, initial.env);
  const observed = new Set<string>();
  const scan = (): void => {
    try {
      const state = current();
      if (owner !== state.session) {
        owner = state.session; observed.clear();
        mailbox = new TeamMailbox(owner, state.directory, state.env);
      }
      const pending = mailbox.pending();
      const active = new Set(pending.map(message => `team:${message.teamId}:${message.seq}`));
      for (const id of observed) if (!active.has(id)) observed.delete(id);
      for (const message of pending) {
        const id = `team:${message.teamId}:${message.seq}`;
        if (observed.has(id)) continue;
        runtimeEvents.publish(owner.id, "team_message", message, id);
        observed.add(id);
      }
    } catch { }
  };
  const unsubscribe = runtimeEvents.subscribe(event => {
    const state = current();
    if (event.sessionId === state.session.id && event.source === "team_message") observed.add(event.id);
  });
  const timer = setInterval(scan, intervalMs); timer.unref();
  return () => {clearInterval(timer); unsubscribe();};
}
