import { listMemoryScopes } from "../gobidgroup/memory-store.js";
import { warmScopeMemories } from "../gobidgroup/memory-search-view.js";
import { sessionDirsFor, warmSessionIndex } from "../gobidgroup/session-search.js";
import { primeSessionLog, sessionLogFile } from "./session-log.js";
import { plainScope } from "./session-layout.js";
import type { PromptMemoryContext } from "./prompt-memories.js";

export interface PrewarmOptions {
  readonly delayMs?: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly onDone?: (scopes: number) => void;
}

export interface PrewarmSteps {
  readonly logBytes: number;
  readonly memoryRows: number;
  readonly sessionBytes: number;
}

export const DEFAULT_PREWARM_STEPS: PrewarmSteps = { logBytes: 128 << 10, memoryRows: 80, sessionBytes: 128 << 10 };
export const PREWARM_MAX_PAUSE_MS = 50;

const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function untilDone(step: () => boolean, signal: AbortSignal): Promise<boolean> {
  for (;;) {
    if (signal.aborted) return false;
    let done = true;
    const started = performance.now();
    try { done = step(); } catch { }
    const busy = performance.now() - started;
    await (busy >= 1 ? pause(Math.min(PREWARM_MAX_PAUSE_MS, Math.ceil(busy))) : yieldTurn());
    if (done) return true;
  }
}

export async function prewarmPromptMemories(ctx: PromptMemoryContext, signal: AbortSignal, steps: PrewarmSteps = DEFAULT_PREWARM_STEPS): Promise<number> {
  const scope = ctx.roomStoreId ?? ctx.sessionId;
  const scopes = [scope, ...listMemoryScopes(ctx.sessionDir, { excludeScope: scope, limit: 60 })];
  await yieldTurn();
  let warmed = 0;
  for (const scopeId of scopes) {
    const log = plainScope(scopeId) ? sessionLogFile(ctx.sessionDir, scopeId) : null;
    if (log && !await untilDone(() => primeSessionLog(log, steps.logBytes), signal)) return warmed;
    if (!await untilDone(() => warmScopeMemories(ctx.sessionDir, scopeId, steps.memoryRows), signal)) return warmed;
    warmed++;
  }
  for (const dir of sessionDirsFor(ctx.sessionDir)) {
    if (!await untilDone(() => warmSessionIndex(dir, steps.sessionBytes), signal)) return warmed;
  }
  return warmed;
}

export function schedulePromptMemoryPrewarm(ctx: PromptMemoryContext, options: PrewarmOptions = {}): () => void {
  const controller = new AbortController();
  if (/^(0|off|false|no)$/i.test(options.env?.["TALOS_MEMORY_PREWARM"] ?? "")) return () => controller.abort();
  const timer = setTimeout(() => {
    void prewarmPromptMemories(ctx, controller.signal).then((scopes) => { if (!controller.signal.aborted) options.onDone?.(scopes); }).catch(() => {});
  }, Math.max(0, options.delayMs ?? 1500));
  timer.unref?.();
  return () => { clearTimeout(timer); controller.abort(); };
}