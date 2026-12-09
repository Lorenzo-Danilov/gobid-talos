export const HEAVY_RENDER_MS = 0;
export const COALESCED_FRAME_MS = 33;

export class RenderCoalescer {
  private costMs = 0;
  private endedAt = -Infinity;
  private timer?: ReturnType<typeof setTimeout>;
  enabled = false;

  constructor(private readonly options: {
    readonly heavyMs?: number;
    readonly frameMs?: number;
    readonly now?: () => number;
    readonly setTimer?: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
    readonly clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
  } = {}) {}

  private now(): number { return (this.options.now ?? (() => performance.now()))(); }

  get pending(): boolean { return this.timer !== undefined; }

  defer(force: boolean, render: () => void): boolean {
    const heavy = this.costMs >= (this.options.heavyMs ?? HEAVY_RENDER_MS);
    const frame = this.options.frameMs ?? COALESCED_FRAME_MS;
    const since = this.now() - this.endedAt;
    if (!this.enabled || force || !heavy || since >= frame) return false;
    if (!this.timer) {
      this.timer = (this.options.setTimer ?? ((run, ms) => setTimeout(run, ms)))(() => {
        this.timer = undefined;
        render();
      }, Math.max(1, Math.ceil(frame - since)));
    }
    return true;
  }

  measure(run: () => void): void {
    this.cancel();
    const started = this.now();
    try { run(); }
    finally {
      this.endedAt = this.now();
      this.costMs = this.endedAt - started;
    }
  }

  cancel(): void {
    if (this.timer) (this.options.clearTimer ?? clearTimeout)(this.timer);
    this.timer = undefined;
  }
}
