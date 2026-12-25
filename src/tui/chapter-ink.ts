import type { ActivityGroup } from "./activity-screen.js";
import { frostPaint, type TuiTheme } from "./branding.js";
import type { StepState } from "./status-wave.js";
import type { ChapterInk } from "./task-chapters.js";

const inks = new WeakMap<TuiTheme, ChapterInk>();

export function chapterInk(theme: TuiTheme): ChapterInk {
  const known = inks.get(theme);
  if (known) return known;
  const painted = theme.bold("x") !== "x";
  const ink: ChapterInk = {
    running: theme.accent, done: theme.green, failed: theme.red, waiting: theme.yellow, muted: theme.muted,
    title: text => theme.bold(theme.silver(text)),
    rail: (light, text) => !painted ? text : (theme.chat?.glow ?? frostPaint)(light, text),
  };
  inks.set(theme, ink);
  return ink;
}

export function taskSteps(groups: readonly ActivityGroup[]): readonly StepState[] {
  const current = groups.find(group => group.tasks.some(task => task.status === "running")) ?? groups[0];
  return (current?.tasks ?? []).map(({ status }) => status === "completed" ? "done" : status === "running" || status === "failed" ? status : "todo");
}
