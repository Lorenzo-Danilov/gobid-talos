import { fitLine } from "./terminal-text.js";

export interface LiveRowsTarget {
  setLiveRows?(key: string, index: number, rows: (columns: number) => readonly string[]): void;
  clearLiveRows?(key: string): void;
}

export interface LiveCardOptions {
  readonly key: string;
  readonly index: number;
  readonly target: LiveRowsTarget;
  readonly tickMs?: number;
}

export const fitLiveRows = (rows: readonly string[], width: number): string[] => rows.map(row => fitLine(row, Math.max(8, width - 1)));

export abstract class LiveCard {
  protected finished = false;
  protected release: () => void = () => {};
  private timer: ReturnType<typeof setInterval> | undefined;

  protected constructor(private readonly live: LiveCardOptions) {}

  protected abstract paint(): void;

  protected show(rows: (columns: number) => readonly string[]): void {
    this.live.target.setLiveRows?.(this.live.key, this.live.index, rows);
  }

  protected tick(): void {
    if (this.timer || this.live.tickMs === 0) return;
    this.timer = setInterval(() => this.paint(), this.live.tickMs ?? 1000);
    this.timer.unref?.();
  }

  protected detach(): void {
    this.finished = true;
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    this.release();
  }

  stop(): void {
    if (this.finished) return;
    this.detach();
    this.live.target.clearLiveRows?.(this.live.key);
  }
}
