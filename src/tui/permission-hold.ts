import { tr } from "./i18n.js";

export const DRAFT_IDLE_MS = 8_000;
export const TYPE_AHEAD_MS = 400;
const POLL_MS = 100;

export interface DraftActivity {
  readonly pending: boolean;
  readonly idleMs: number;
}

export interface DraftControl {
  draftActivity?(): DraftActivity;
  setRoomStatus?(label: string | null, state?: "running" | "done" | "failed"): void;
}

const isTyping = (ctl: DraftControl, idleMs: number): boolean => {
  const draft = ctl.draftActivity?.();
  return draft?.pending === true && draft.idleMs < idleMs;
};

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const done = (): void => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

export function draftHoldsPermission(ctl: DraftControl, idleMs = DRAFT_IDLE_MS): boolean {
  return isTyping(ctl, idleMs);
}

export async function waitForDraft(ctl: DraftControl, signal?: AbortSignal, options: { readonly idleMs?: number; readonly pollMs?: number } = {}): Promise<void> {
  const idleMs = options.idleMs ?? DRAFT_IDLE_MS;
  if (!isTyping(ctl, idleMs)) return;
  ctl.setRoomStatus?.(tr("Permesso in attesa: invia o cancella il messaggio, oppure fermati {seconds} secondi", "Permission waiting: send or clear your message, or stop typing for {seconds} seconds", { seconds: Math.ceil(idleMs / 1000) }), "running");
  try {
    while (!signal?.aborted && isTyping(ctl, idleMs)) await pause(options.pollMs ?? POLL_MS, signal);
  } finally { ctl.setRoomStatus?.(null); }
}

export class TypeAheadGuard {
  private quietUntil: number;

  constructor(private readonly now: () => number = Date.now, private readonly quietMs = TYPE_AHEAD_MS) { this.quietUntil = now() + quietMs; }

  get active(): boolean { return this.now() < this.quietUntil; }

  typed(): void { this.quietUntil = this.now() + this.quietMs; }
}
