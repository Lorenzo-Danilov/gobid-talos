export interface SleepSpan { readonly from: number; readonly to: number }

export interface SleepWatchOptions {
  readonly wall?: () => number;
  readonly mono?: () => number;
  readonly cpu?: () => number;
  readonly tickMs?: number;
  readonly minimumMs?: number;
  readonly clockStops?: boolean;
  readonly clockRuns?: boolean;
}

interface Reading { readonly wall: number; readonly mono: number; readonly cpu: number }

const KEPT_SPANS = 50;
const BUSY_SHARE = 0.5;
const REARM_ABOVE_MS = 1000;

const processCpuMs = (): number => {
  const usage = process.cpuUsage();
  return (usage.user + usage.system) / 1000;
};

export class SleepWatch {
  private readonly tickMs: number;
  private readonly minimumMs: number;
  private readonly clockStops: boolean;
  private readonly clockRuns: boolean;
  private readonly listeners = new Set<(span: SleepSpan) => void>();
  private spans: readonly SleepSpan[] = [];
  private last: Reading | undefined;

  constructor(private readonly options: SleepWatchOptions = {}) {
    this.tickMs = options.tickMs ?? 5000;
    this.minimumMs = options.minimumMs ?? 60_000;
    this.clockStops = options.clockStops ?? process.platform === "linux";
    this.clockRuns = options.clockRuns ?? (process.platform !== "linux" || Boolean(process.versions["bun"]));
  }

  now(): number { return (this.options.wall ?? Date.now)(); }

  private read(): Reading {
    return { wall: this.now(), mono: (this.options.mono ?? (() => performance.now()))(), cpu: (this.options.cpu ?? processCpuMs)() };
  }

  start(): void {
    if (this.last) return;
    this.last = this.read();
    setInterval(() => this.check(), this.tickMs).unref?.();
  }

  check(): void {
    if (!this.last) return;
    const before = this.last, now = this.read();
    this.last = now;
    const wall = now.wall - before.wall, mono = now.mono - before.mono;
    const hidden = this.clockStops ? wall - mono : 0;
    const silent = this.clockRuns ? Math.min(wall, mono) - this.tickMs : 0;
    const idle = now.cpu - before.cpu < silent * BUSY_SHARE;
    const slept = Math.max(hidden, idle ? silent : 0);
    if (slept >= this.minimumMs) this.record({ from: now.wall - slept, to: now.wall });
  }

  record(span: SleepSpan): void {
    this.spans = [...this.spans, span].slice(-KEPT_SPANS);
    for (const listener of [...this.listeners]) listener(span);
  }

  onWake(listener: (span: SleepSpan) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  since(at: number): readonly SleepSpan[] { return this.spans.filter(span => span.to > at); }

  sleptSince(at: number): number {
    return this.since(at).reduce((total, span) => total + span.to - Math.max(span.from, at), 0);
  }

  awakeSince(at: number): number {
    this.check();
    return Math.max(0, this.now() - at - this.sleptSince(at));
  }
}

export const sleepWatch = new SleepWatch();

export interface AwakeTimer { clear(): void; unref(): void }

export function awakeTimeout(run: () => void, ms: number, watch: SleepWatch = sleepWatch): AwakeTimer {
  watch.start();
  const started = watch.now();
  let timer: ReturnType<typeof setTimeout>, detached = false;
  const arm = (delay: number): void => {
    timer = setTimeout(() => {
      const left = ms - watch.awakeSince(started);
      if (left > REARM_ABOVE_MS && watch.sleptSince(started) > 0) arm(left);
      else run();
    }, delay);
    if (detached) timer.unref?.();
  };
  arm(ms);
  return { clear: () => clearTimeout(timer), unref: () => { detached = true; timer.unref?.(); } };
}

const followedFrom = new WeakMap<object, number>();

export function sleepsDuring(session: object, watch: SleepWatch = sleepWatch): readonly SleepSpan[] {
  watch.start();
  watch.check();
  const from = followedFrom.get(session);
  if (from !== undefined) return watch.since(from);
  followedFrom.set(session, watch.now());
  return [];
}
