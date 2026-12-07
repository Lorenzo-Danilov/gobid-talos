import type { ToolCallPart } from "./types.js";

export function toolConcurrency(env: NodeJS.ProcessEnv): number {
  const raw = env["TALOS_TOOL_CONCURRENCY"];
  if (!raw?.trim()) return 4;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? Math.min(16, Math.floor(value)) : 4;
}

export interface ToolResource {
  readonly key: string;
  readonly write: boolean;
}

export async function* scheduleToolCalls<T>(
  calls: readonly ToolCallPart[],
  options: {
    readonly concurrency: number;
    readonly parallel: (call: ToolCallPart) => boolean;
    readonly run: (call: ToolCallPart) => Promise<T>;
    readonly resource?: (call: ToolCallPart) => ToolResource | undefined;
  },
): AsyncGenerator<{ readonly call: ToolCallPart; readonly result: T }> {
  const limit = Number.isFinite(options.concurrency)
    ? Math.max(1, Math.min(16, Math.floor(options.concurrency))) : 1;
  let cursor = 0;
  while (cursor < calls.length) {
    const start = cursor++;
    if (limit > 1 && options.parallel(calls[start]!)) {
      const reads = new Set<string>();
      const writes = new Set<string>();
      const fits = (call: ToolCallPart): boolean => {
        const resource = options.resource?.(call);
        if (!resource) return true;
        if (writes.has(resource.key) || (resource.write && reads.has(resource.key))) return false;
        (resource.write ? writes : reads).add(resource.key);
        return true;
      };
      fits(calls[start]!);
      while (cursor < calls.length && cursor - start < limit && options.parallel(calls[cursor]!) && fits(calls[cursor]!)) cursor++;
    }
    const window = calls.slice(start, cursor);
    const outcomes = await Promise.allSettled(window.map((call) => Promise.resolve().then(() => options.run(call))));
    for (let index = 0; index < window.length; index++) {
      const outcome = outcomes[index]!;
      if (outcome.status === "rejected") throw outcome.reason;
      yield { call: window[index]!, result: outcome.value };
    }
  }
}
