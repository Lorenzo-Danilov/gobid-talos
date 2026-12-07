import { watch, type FSWatcher } from "node:fs";
import type { WorkspaceMessage, WorkspaceSession } from "./workspace-sessions.js";

const WATCHED_POLL_MS = 6_000;
const UNWATCHED_POLL_MS = 3_000;
const DEBOUNCE_MS = 40;

export interface WorkspaceInboxWatch {
  humanTurn(): void;
  isWake(text: string): boolean;
  dispose(): void;
}

export function watchWorkspaceInbox(options: {
  readonly channel: () => WorkspaceSession | undefined;
  readonly busy: () => boolean;
  readonly wake: (prompt: string, messages: readonly WorkspaceMessage[]) => boolean | void;
  readonly wakeNotification?: (messages:readonly WorkspaceMessage[])=>boolean|void;
  readonly onPending?: (messages: readonly WorkspaceMessage[]) => void;
  readonly onLimit?: (messages: readonly WorkspaceMessage[]) => void;
  readonly intervalMs?: number;
  readonly maxWakes?: number;
}): WorkspaceInboxWatch {
  const maxWakes = options.maxWakes ?? 3;
  const prompts = new Set<string>();
  let observedChannel: WorkspaceSession | undefined;
  let observed = new Set<string>();
  let wakes = 0;
  let limited = false;
  let disposed = false;
  let running = false;
  let again = false;
  let watched: { readonly dir: string; readonly watcher: FSWatcher } | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let soon: ReturnType<typeof setTimeout> | undefined;

  const unwatch = (): void => {
    try { watched?.watcher.close(); } catch { }
    watched = undefined;
  };
  const arm = (channel: WorkspaceSession | undefined): void => {
    const dir = channel?.inboxDir;
    if (watched?.dir === dir) return;
    unwatch();
    if (!dir) return;
    try {
      const watcher = watch(dir, { persistent: false }, () => schedule());
      watcher.on("error", () => { if (watched?.watcher === watcher) unwatch(); });
      watched = { dir, watcher };
    } catch { }
  };

  const deliver = async (): Promise<void> => {
    const channel = options.channel();
    arm(channel);
    const pending = channel ? await channel.pendingAsync(options.onPending ? 16 : 4) : [];
    if (disposed || options.channel() !== channel) return;
    if (observedChannel !== channel) {observedChannel = channel; observed.clear();}
    const fresh = pending.filter(message => !observed.has(message.id));
    observed = new Set(pending.map(message => message.id));
    if (fresh.length) options.onPending?.(fresh);
    const messages = pending.slice(0, 4);
    if (disposed || !messages.length || options.busy()) return;
    const fromAgents = messages.every((message) => message.kind === "agent");
    if (!fromAgents && wakes >= maxWakes) {
      if (!limited) { limited = true; options.onLimit?.(messages); }
      return;
    }
    if(options.wakeNotification){if(options.wakeNotification(messages)!==false&&!fromAgents)wakes++;return;}
    const senders = [...new Set(messages.map((message) => message.fromLabel || message.fromSession))];
    const prompt = fromAgents
      ? `${senders.length === 1 ? "Il sub agent" : "I sub agent"} ${senders.join(", ")} ${senders.length === 1 ? "ha" : "hanno"} finito: leggi il risultato e continua.`
      : `Messaggio da ${senders.length === 1 ? "un'altra sessione" : "altre sessioni"} Talos in questa cartella (${senders.join(", ")}): `
        + "leggilo e rispondi o agisci se serve.";
    prompts.add(prompt);
    if (options.wake(prompt, messages) !== false && !fromAgents) wakes++;
  };

  const tick = async (): Promise<void> => {
    if (disposed) return;
    if (running) { again = true; return; }
    running = true;
    try { await deliver(); }
    catch { }
    finally { running = false; }
    if (again && !disposed) { again = false; schedule(); }
  };

  function schedule(): void {
    if (disposed || soon) return;
    soon = setTimeout(() => { soon = undefined; void tick(); }, DEBOUNCE_MS);
    soon.unref();
  }

  const loop = (): void => {
    if (disposed) return;
    const delay = options.intervalMs ?? (watched ? WATCHED_POLL_MS : UNWATCHED_POLL_MS);
    poll = setTimeout(() => { void tick().finally(loop); }, delay);
    poll.unref();
  };

  schedule();
  loop();
  return {
    humanTurn() { wakes = 0; limited = false; },
    isWake(text) { return prompts.has(text.trim()); },
    dispose() {
      disposed = true;
      if (poll) clearTimeout(poll);
      if (soon) clearTimeout(soon);
      poll = soon = undefined;
      unwatch();
    },
  };
}
