import { AsyncLocalStorage } from "node:async_hooks";
import type { BackgroundManager, BgTask } from "./background.js";
import { sleepWatch } from "./sleep-watch.js";

const DEFAULT_AUTO_BACKGROUND_MS = 10_000;
const finalResult = new AsyncLocalStorage<boolean>();

export function withFinalResult<T>(run: () => Promise<T>): Promise<T> {
  return finalResult.run(true, run);
}

export function autoBackgroundMs(env: NodeJS.ProcessEnv): number {
  if (finalResult.getStore()) return 0;
  const configured = Number(env["TALOS_BASH_AUTO_BACKGROUND_MS"] ?? DEFAULT_AUTO_BACKGROUND_MS);
  return Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_AUTO_BACKGROUND_MS;
}

export function remainingForegroundMs(task: BgTask): number | undefined {
  return task.foregroundLimitMs === undefined ? undefined
    : Math.max(0, task.foregroundLimitMs - sleepWatch.awakeSince(task.startedAt));
}

export function overtimeNote(task: BgTask): string {
  return `Ha superato il tempo massimo di ${(task.foregroundLimitMs ?? 0) / 1000}s.`;
}

export function stopMovedCommands(manager: BackgroundManager): void {
  for (const task of manager.running()) if (task.foregroundLimitMs !== undefined) manager.kill(task.id, "aborted");
}
