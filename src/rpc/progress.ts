import type { AgentEvent } from "../core/types.js";
import { GenerationProgressTracker, type GenerationProgress } from "../tui/generation-progress.js";

export interface RpcProgress {
  readonly activity: string | null;
  readonly phase: GenerationProgress["phase"] | null;
  readonly tokens: number;
  readonly estimated: boolean;
  readonly files: readonly { readonly path: string; readonly operation: "write" | "edit" }[];
}

export const PROGRESS_INTERVAL_MS = 120;

function toRpc(progress: GenerationProgress): RpcProgress {
  return {
    activity: progress.active ? progress.activity ?? null : null,
    phase: progress.active ? progress.phase ?? null : null,
    tokens: progress.tokens,
    estimated: progress.estimated,
    files: (progress.files ?? []).slice(0, 16).map((file) => ({ path: file.path, operation: file.operation })),
  };
}

function sameShape(a: RpcProgress | null, b: RpcProgress): boolean {
  return Boolean(a) && a!.activity === b.activity && a!.phase === b.phase && a!.files.length === b.files.length
    && a!.files.every((file, index) => file.path === b.files[index]!.path && file.operation === b.files[index]!.operation);
}

export class RpcProgressRelay {
  private readonly tracker = new GenerationProgressTracker();
  private last: RpcProgress | null = null;
  private lastAt = 0;
  private pending: RpcProgress | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly send: (progress: RpcProgress) => void,
    private readonly now: () => number = Date.now,
    private readonly interval = PROGRESS_INTERVAL_MS,
  ) {}

  observe(event: AgentEvent): boolean {
    const result = this.tracker.observe(event);
    if (result === undefined) return event.type === "tool_delta";
    if (result === null) {
      this.flush();
      this.reset();
      return false;
    }
    this.offer(toRpc(result), event.type !== "tool_delta" && event.type !== "text" && event.type !== "reasoning");
    return event.type === "tool_delta";
  }

  private offer(progress: RpcProgress, urgent: boolean): void {
    const changed = !sameShape(this.last, progress);
    const elapsed = this.now() - this.lastAt;
    if (urgent || (changed && elapsed >= this.interval)) {
      this.cancel();
      this.emit(progress);
      return;
    }
    this.pending = progress;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), Math.max(0, this.interval - elapsed));
  }

  private emit(progress: RpcProgress): void {
    this.pending = null;
    this.last = progress;
    this.lastAt = this.now();
    this.send(progress);
  }

  flush(): void {
    const pending = this.pending;
    this.cancel();
    if (pending) this.emit(pending);
  }

  private cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = null;
  }

  reset(): void {
    this.cancel();
    this.last = null;
    this.lastAt = 0;
  }
}
