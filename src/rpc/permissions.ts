import type { TalosPermMode } from "../core/config.js";
import { hookToolContext } from "../hooks/tool-context.js";

export interface RpcPermissionRequest {
  readonly requestId: string;
  readonly action: string;
  readonly detail: string;
}

export type RpcPermissionMode = "auto" | "interactive" | "allow";

export function parsePermissionMode(value: unknown): RpcPermissionMode | null {
  return value === "auto" || value === "interactive" || value === "allow" ? value : null;
}

export class RpcPermissionBroker {
  private readonly pending = new Map<string, (answer: boolean | TalosPermMode, note?: string) => void>();
  private counter = 0;
  private currentMode: RpcPermissionMode = "auto";

  constructor(
    private readonly fallback: () => Promise<boolean>,
    private readonly emit: (request: RpcPermissionRequest) => void,
  ) {}

  get mode(): RpcPermissionMode {
    return this.currentMode;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  setMode(mode: RpcPermissionMode): void {
    this.currentMode = mode;
    if (mode !== "interactive") this.cancelAll();
  }

  readonly confirm = async (action: string, detail: string, signal?: AbortSignal): Promise<boolean> =>
    (await this.ask(action, detail, signal)) !== false;

  readonly ask = (action: string, detail: string, signal?: AbortSignal): Promise<boolean | TalosPermMode> => {
    if (this.currentMode === "allow") return Promise.resolve(true);
    if (this.currentMode === "auto") return this.fallback();
    if (signal?.aborted) return Promise.resolve(false);
    this.counter += 1;
    const requestId = `perm-${this.counter}`, noteRefusal = hookToolContext.getStore()?.noteRefusal;
    return new Promise<boolean | TalosPermMode>((resolve) => {
      const onAbort = () => this.settle(requestId, false);
      this.pending.set(requestId, (answer, note) => {
        if (answer === false && note) noteRefusal?.(note);
        signal?.removeEventListener("abort", onAbort);
        resolve(answer);
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      this.emit({ requestId, action, detail });
    });
  };

  answer(requestId: string, allow: boolean, mode?: TalosPermMode | null, note?: string): boolean {
    return this.settle(requestId, allow && mode ? mode : allow, note);
  }

  cancelAll(): void {
    for (const requestId of [...this.pending.keys()]) this.settle(requestId, false);
  }

  private settle(requestId: string, answer: boolean | TalosPermMode, note?: string): boolean {
    const resolve = this.pending.get(requestId);
    if (!resolve) return false;
    this.pending.delete(requestId);
    resolve(answer, note);
    return true;
  }
}
