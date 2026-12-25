import type { CommandWorkflowRun, StepRecord } from "../core/command-workflows.js";
import { getLanguage, tr } from "./i18n.js";
import { plainText } from "./terminal-text.js";
import { LiveCard, fitLiveRows, type LiveCardOptions } from "./live-card.js";
import type { TuiTheme } from "./branding.js";

export type WorkflowLiveStyle = Pick<TuiTheme, "dim" | "green" | "red" | "yellow" | "accent">;

const MAX_STEPS = 12;

function stepTitle(name: string): string {
  const text = plainText(name).replace(/[-_]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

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
  const name = stepTitle(step.name);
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

function endRow(run: CommandWorkflowRun, elapsed: string, style: WorkflowLiveStyle): string {
  const done = run.steps.filter(step => step.state === "succeeded").length, total = run.steps.filter(step => step.state !== "skipped").length;
  if (run.state === "succeeded") return style.green("✓") + " " + style.dim(tr("Completato", "Completed") + " · " + tr("{done}/{total} passi", "{done}/{total} steps", { done, total }) + elapsed);
  const step = run.steps.find(item => item.state === (run.state === "failed" ? "failed" : "stopped"));
  const where = step ? " · " + stepTitle(step.name) : "";
  if (run.state === "failed") return style.red("✗ " + tr("Non riuscito", "Failed")) + where + style.dim((step?.reason ? " · " + plainText(step.reason) : "") + elapsed);
  return style.yellow("■ " + tr("Fermato", "Stopped")) + style.dim(where + elapsed);
}

export function workflowLiveRows(run: CommandWorkflowRun, now: number, width: number, style: WorkflowLiveStyle): string[] {
  const fit = (rows: readonly string[]): string[] => fitLiveRows(rows, width);
  const started = Date.parse(run.started_at), ended = run.ended_at ? Date.parse(run.ended_at) : now;
  const elapsed = Number.isFinite(started) ? " · " + elapsedText(ended - started) : "";
  if (run.state !== "running") return fit(["   └ " + endRow(run, elapsed, style)]);
  const done = run.steps.filter(step => step.state !== "pending" && step.state !== "running").length;
  const { from, to } = visibleSteps(run.steps), after = run.steps.length - to;
  return fit([
    "   └ " + style.dim(tr("{done}/{total} passi", "{done}/{total} steps", { done, total: run.steps.length }) + elapsed),
    ...(from ? ["     " + style.dim(from === 1 ? tr("… 1 passo prima", "… 1 earlier step") : tr("… {count} passi prima", "… {count} earlier steps", { count: from }))] : []),
    ...run.steps.slice(from, to).map(step => "     " + liveStepRow(step, now, style)),
    ...(after ? ["     " + style.dim(after === 1 ? tr("… un altro passo", "… 1 more step") : tr("… altri {count} passi", "… {count} more steps", { count: after }))] : []),
  ]);
}

export interface WorkflowLiveSource {
  subscribe(listener: (run: CommandWorkflowRun) => void): () => void;
}

export class WorkflowLiveCard extends LiveCard {
  private run: CommandWorkflowRun | null = null;
  private background = false;

  constructor(private readonly options: LiveCardOptions & {
    readonly name: string;
    readonly source: WorkflowLiveSource;
    readonly style: WorkflowLiveStyle;
    readonly now?: () => number;
  }) {
    super(options);
    this.release = options.source.subscribe(run => {
      if (this.finished || run.workflow !== options.name || this.run && this.run.id !== run.id) return;
      this.run = run;
      this.paint();
      if (run.state !== "running") { if (this.background) this.detach(); return; }
      this.tick();
    });
  }

  protected paint(): void {
    if (this.finished || !this.run) return;
    const { style, now = Date.now } = this.options, run = this.run;
    this.show(columns => workflowLiveRows(run, now(), columns, style));
  }

  get following(): boolean { return this.background; }

  result(output: string): void {
    if (this.finished) return;
    if (!this.run || !startedInBackground(output, this.run.id)) { this.stop(); return; }
    this.background = true;
    if (this.run.state !== "running") this.detach();
  }
}

function startedInBackground(output: string, id: string): boolean {
  try { return (JSON.parse(output) as { run_id?: unknown }).run_id === id; } catch { return false; }
}
