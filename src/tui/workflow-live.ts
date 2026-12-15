import type { CommandWorkflowRun, StepRecord } from "../core/command-workflows.js";
import { getLanguage, tr } from "./i18n.js";
import { fitLine, plainText } from "./terminal-text.js";
import type { TuiTheme } from "./branding.js";

export type WorkflowLiveStyle = Pick<TuiTheme, "dim" | "green" | "red" | "yellow" | "accent">;

const MAX_STEPS = 8;

export function elapsedText(ms: number): string {
  const total = Math.max(0, ms) / 1000;
  if (total < 60) return `${total.toFixed(1).replace(".", getLanguage() === "en" ? "." : ",")} s`;
  const minutes = Math.floor(total / 60), seconds = Math.floor(total % 60);
  return minutes < 60 ? `${minutes} min ${seconds} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function visibleSteps(steps: readonly StepRecord[]): { readonly from: number; readonly to: number } {
  if (steps.length <= MAX_STEPS) return { from: 0, to: steps.length };
  const running = steps.findIndex(step => step.state === "running" || step.state === "pending");
  const focus = running < 0 ? steps.length - 1 : running;
  const from = Math.max(0, Math.min(focus - 2, steps.length - MAX_STEPS));
  return { from, to: from + MAX_STEPS };
}

function liveStepRow(step: StepRecord, now: number, style: WorkflowLiveStyle): string {
  const name = plainText(step.name);
  switch (step.state) {
    case "succeeded": return `${style.green("✓")} ${style.dim(name)}${step.duration_ms !== undefined ? style.dim("  " + elapsedText(step.duration_ms)) : ""}`;
    case "failed": return `${style.red("✗")} ${name}${style.dim("  " + [step.reason ?? "", step.duration_ms !== undefined ? elapsedText(step.duration_ms) : ""].filter(Boolean).join(" · "))}`;
    case "running": {
      const started = step.started_at ? Date.parse(step.started_at) : NaN;
      const elapsed = Number.isFinite(started) ? " · " + elapsedText(now - started) : "";
      return `${style.accent("•")} ${name}${style.dim("  " + tr("in corso", "running") + elapsed)}`;
    }
    case "skipped": return style.dim(`– ${name}  ${tr("saltato", "skipped")}`);
    case "stopped": return `${style.yellow("■")} ${style.dim(name + "  " + tr("fermato", "stopped"))}`;
    default: return style.dim(`○ ${name}`);
  }
}

export function workflowLiveRows(run: CommandWorkflowRun, now: number, width: number, style: WorkflowLiveStyle): string[] {
  const done = run.steps.filter(step => step.state !== "pending" && step.state !== "running").length;
  const started = Date.parse(run.started_at);
  const elapsed = Number.isFinite(started) ? " · " + elapsedText(now - started) : "";
  const head = "   ⎿ " + style.dim(tr("{done}/{total} passi", "{done}/{total} steps", { done, total: run.steps.length }) + elapsed);
  const { from, to } = visibleSteps(run.steps);
  const rows = [head];
  if (from > 0) rows.push("     " + style.dim(tr("… {count} passi prima", "… {count} earlier steps", { count: from })));
  for (const step of run.steps.slice(from, to)) rows.push("     " + liveStepRow(step, now, style));
  if (to < run.steps.length) rows.push("     " + style.dim(tr("… altri {count} passi", "… {count} more steps", { count: run.steps.length - to })));
  return rows.map(row => fitLine(row, Math.max(8, width - 1)));
}

export interface WorkflowLiveTarget {
  logLength(): number;
  replaceTail?(lines: readonly string[], count: number): void;
}

export interface WorkflowLiveSource {
  subscribe(listener: (run: CommandWorkflowRun) => void): () => void;
}

export class WorkflowLiveCard {
  private shown = 0;
  private end: number;
  private run: CommandWorkflowRun | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly release: () => void;
  private finished = false;

  constructor(private readonly options: {
    readonly name: string;
    readonly target: WorkflowLiveTarget;
    readonly source: WorkflowLiveSource;
    readonly style: WorkflowLiveStyle;
    readonly width: () => number;
    readonly now?: () => number;
    readonly tickMs?: number;
  }) {
    this.end = options.target.logLength();
    this.release = options.source.subscribe(run => {
      if (this.finished || run.workflow !== options.name || this.run && this.run.id !== run.id) return;
      this.run = run;
      if (run.state !== "running") { this.stop(); return; }
      this.paint();
      if (!this.timer && options.tickMs !== 0) {
        this.timer = setInterval(() => this.paint(), options.tickMs ?? 1000);
        this.timer.unref?.();
      }
    });
  }

  get rows(): number { return this.shown; }

  private owned(): boolean {
    return Boolean(this.options.target.replaceTail) && this.options.target.logLength() === this.end + this.shown;
  }

  private paint(): void {
    if (this.finished || !this.run) return;
    if (!this.owned()) { this.detach(); return; }
    const rows = workflowLiveRows(this.run, (this.options.now ?? Date.now)(), this.options.width(), this.options.style);
    this.options.target.replaceTail!(rows, this.shown);
    this.shown = rows.length;
  }

  private detach(): void {
    this.finished = true;
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    this.release();
  }

  stop(): void {
    if (this.finished) return;
    const owned = this.owned();
    this.detach();
    if (owned && this.shown) this.options.target.replaceTail!([], this.shown);
    this.shown = 0;
  }
}
