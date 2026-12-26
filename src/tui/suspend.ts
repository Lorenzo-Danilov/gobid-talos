import { withScreenLoan } from "./screen-loan.js";
import { selectorClosed } from "./selector.js";
import { FULL_SCREEN_MODES, RELEASE_SCREEN } from "./terminal-handover.js";
import { tr } from "./i18n.js";
import type { InputControl } from "./repl.js";

export interface SuspendIo {
  readonly platform: NodeJS.Platform;
  readonly interactive: boolean;
  release(): void;
  retake(): void;
  stop(): void;
  onContinue(listener: () => void): () => void;
  wait(ms: number): Promise<void>;
}

const STOP_MS = 500;

export function terminalSuspendIo(nativeScroll: boolean): SuspendIo {
  return {
    platform: process.platform,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stdin.setRawMode),
    release: () => {
      process.stdin.setRawMode?.(false); process.stdin.pause();
      process.stdout.write((nativeScroll ? "\x1b[0m\x1b[?2004l\x1b[?25h" : RELEASE_SCREEN) + "\x1b[0 q" + tr("Talos è sospeso. Scrivi fg per riprenderlo.", "Talos is suspended. Type fg to resume it.") + "\n");
    },
    retake: () => { process.stdout.write(nativeScroll ? "\x1b[?2004h" : FULL_SCREEN_MODES); },
    stop: () => { process.kill(0, "SIGTSTP"); },
    onContinue: listener => { process.once("SIGCONT", listener); return () => { process.off("SIGCONT", listener); }; },
    wait: ms => new Promise(resolve => { setTimeout(resolve, ms); }),
  };
}

export async function suspendTalos(ctl: Pick<InputControl, "setOverlay" | "pause" | "resume" | "refresh" | "setRoomStatus">, io: SuspendIo, signal: AbortSignal): Promise<void> {
  const unavailable = (): void => { ctl.setRoomStatus?.(tr("Qui Talos non si può sospendere: serve una shell che lo abbia avviato, su Linux o macOS.", "Talos cannot be suspended here: it needs a shell that started it, on Linux or macOS."), "done", 6000); };
  if (io.platform === "win32" || !io.interactive) return unavailable();
  await selectorClosed();
  let resumed = false;
  const lent = await withScreenLoan(ctl, signal, async () => {
    ctl.setOverlay(null);
    ctl.pause();
    const forget = io.onContinue(() => { resumed = true; });
    try { io.release(); io.stop(); await io.wait(STOP_MS); } catch { resumed = false; }
    finally { forget(); io.retake(); ctl.resume(); ctl.refresh?.(); }
  });
  if (lent && !resumed) unavailable();
}
