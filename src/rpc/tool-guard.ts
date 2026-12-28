import type { ExtensionHost } from "../extensions/loader.js";
import type { EventOutcome, Extension, ExtensionEvents } from "../extensions/types.js";

export type RpcToolGuardEvent = { readonly type: "tool_guard_request"; readonly requestId: string; readonly toolName: string; readonly input: Readonly<Record<string, unknown>> };
export interface ToolGuardHost { workerGuard?: Pick<ExtensionHost, "emit" | "hasHandlers">; setBundle(id: string, extension: Extension | null): Promise<void> }

const BUNDLE = "rpc-tool-guard", ANSWER_MS = 120_000;

export class RpcToolGuard {
  private readonly pending = new Map<string, (outcome: EventOutcome | undefined) => void>();
  private counter = 0;

  constructor(private readonly host: ToolGuardHost | undefined, private readonly emit: (event: RpcToolGuardEvent) => void, private readonly answerMs = ANSWER_MS) {}

  async enable(enabled: boolean): Promise<void> {
    if (!this.host) throw new Error("controllo degli strumenti non disponibile in questa sessione");
    await this.host.setBundle(BUNDLE, enabled ? api => { api.on("tool_call", ({ toolName, input, signal }) => this.ask(toolName, input, signal)); } : null);
    this.host.workerGuard = enabled ? { hasHandlers: event => event === "tool_call", emit: async (event, payload) => {
      if (event !== "tool_call") return [];
      const { toolName, input, signal } = payload as ExtensionEvents["tool_call"], outcome = await this.ask(toolName, input, signal);
      return outcome ? [outcome] : [];
    } } : undefined;
    if (!enabled) this.cancelAll();
  }

  answer(requestId: unknown, allow: boolean, reason?: string, input?: Record<string, unknown>): boolean {
    const settle = typeof requestId === "string" ? this.pending.get(requestId) : undefined;
    settle?.(allow ? input && { updatedInput: input, replaceInput: true } : { block: true, reason: reason?.trim() || "Fermato dal flusso che usa Talos" });
    return settle !== undefined;
  }

  cancelAll(): void {
    for (const settle of [...this.pending.values()]) settle({ block: true, reason: "Il flusso che usa Talos si e' scollegato" });
  }

  private ask(toolName: string, input: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<EventOutcome | void> {
    if (signal?.aborted) return Promise.resolve({ block: true, reason: "interrotto" });
    this.counter += 1;
    const requestId = `tool-${this.counter}`;
    return new Promise<EventOutcome | void>(resolve => {
      const settle = (outcome: EventOutcome | undefined): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", interrupted);
        this.pending.delete(requestId);
        resolve(outcome);
      };
      const interrupted = (): void => settle({ block: true, reason: "interrotto" });
      const timer = setTimeout(() => settle({ block: true, reason: "Il flusso che usa Talos non ha risposto in tempo" }), this.answerMs);
      signal?.addEventListener("abort", interrupted, { once: true });
      this.pending.set(requestId, settle);
      this.emit({ type: "tool_guard_request", requestId, toolName, input });
    });
  }
}
