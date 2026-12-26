import type { Harness } from "../core/bootstrap.js";
import { backgroundManager } from "../core/background.js";
import { CommandWorkflowStore } from "../core/command-workflows.js";
import { GoalStore } from "../core/goals.js";
import { monitors } from "../core/monitors.js";
import { ScheduledPrompts } from "../core/scheduled-prompts.js";
import { workflowJobs } from "../core/workflow-jobs.js";
import { WorkflowStore } from "../core/workflows.js";
import { kingdomLive } from "../gobidgroup/kingdom-live.js";
import { sessionDuration } from "./agent-sessions-screen.js";
import { agentName } from "./agent-label.js";
import { tr } from "./i18n.js";
import { scheduleDetail, scheduleLabel } from "./schedule-editor.js";
import { oneLine, plainText } from "./terminal-text.js";

export interface ActiveRow { readonly label: string; readonly detail: string }
export interface ActiveSection { readonly title: string; readonly command: string; readonly rows: readonly ActiveRow[] }

type ActiveHarness = Pick<Harness, "config" | "env" | "session"> & Partial<Pick<Harness, "workSessionIds" | "mcp" | "plugins">>;

const MAX_LABEL = 160;
const REMOTE_ACTIVE = new Set(["working", "input_required", "unknown"]);

function row(label: string, ...details: readonly (string | undefined)[]): ActiveRow {
  const text = oneLine(plainText(label));
  return { label: text.length > MAX_LABEL ? text.slice(0, MAX_LABEL - 1) + "…" : text, detail: details.filter(Boolean).join(" · ") };
}

function collect<T>(read: () => readonly T[]): readonly T[] {
  try { return read(); } catch { return []; }
}

function goalRows(harness: ActiveHarness, sessionIds: readonly string[]): readonly ActiveRow[] {
  return sessionIds.flatMap((id) => collect(() => {
    const goal = new GoalStore(harness.config.sessionDir, id).read();
    if (goal?.state !== "active" && goal?.state !== "paused") return [];
    return [row(goal.condition, goal.state === "paused" ? tr("in pausa", "paused") : tr("in corso", "in progress"), tr("giro {count}", "round {count}", { count: goal.rounds }))];
  }));
}

function workflowRows(harness: ActiveHarness, sessionIds: readonly string[], now: number): readonly ActiveRow[] {
  const scripts = new WorkflowStore(harness.env);
  return [
    ...sessionIds.flatMap((id) => workflowJobs.list(id)).filter((job) => job.status === "running").map((job) => {
      const calls = collect(() => scripts.read(job.id, job.sessionId).calls);
      return row(job.name, sessionDuration(now - job.startedAt), calls.length ? tr("{done}/{total} agenti", "{done}/{total} agents", { done: calls.filter((call) => call.state === "completed").length, total: calls.length }) : undefined);
    }),
    ...collect(() => new CommandWorkflowStore(harness.config.cwd, harness.env).runs()).filter((run) => run.state === "running").map((run) =>
      row(run.workflow, sessionDuration(now - Date.parse(run.started_at)), run.steps.find((step) => step.state === "running")?.name)),
  ];
}

export function activeWork(harness: ActiveHarness, extraSessions: readonly string[] = [], now = Date.now()): readonly ActiveSection[] {
  const sessionIds = [...new Set([harness.session.id, ...harness.workSessionIds?.() ?? [], ...extraSessions])];
  const schedules = new ScheduledPrompts(harness.env);
  const sections: readonly ActiveSection[] = [
    { title: tr("Obiettivo", "Goal"), command: "/goal", rows: goalRows(harness, sessionIds) },
    { title: tr("Collaboratori", "Helpers"), command: "/agents", rows: kingdomLive.activeWorkers().map((worker) => row(agentName(worker.slug))) },
    { title: "Workflow", command: "/workflow", rows: workflowRows(harness, sessionIds, now) },
    { title: tr("Comandi in background", "Background commands"), command: "/shell", rows: backgroundManager.snapshots().filter((task) => task.status === "running").map((task) => row(task.description ?? task.command, task.id)) },
    { title: tr("Cosa tiene d'occhio Talos", "What Talos is watching"), command: "/monitor", rows: sessionIds.flatMap((id) => monitors.list(id)).filter((item) => item.status === "running" && !item.shell).map((item) => row(item.source, item.id)) },
    { title: tr("Lavori remoti", "Remote jobs"), command: "/mcp-tasks", rows: [harness.mcp, harness.plugins?.mcp].flatMap((runtime) => sessionIds.flatMap((id) => collect(() => runtime?.tasks(id) ?? [])))
      .filter((task) => REMOTE_ACTIVE.has(task.status)).map((task) => row(`${task.server}: ${task.message ?? task.status}`, task.id)) },
    { title: tr("Richieste programmate", "Scheduled requests"), command: "/loop", rows: sessionIds.flatMap((id) => collect(() => schedules.list(id))).filter((task) => task.active && task.expiresAt > now || task.stopped).map((task) => row(scheduleLabel(task), scheduleDetail(task))) },
  ];
  return sections.filter((section) => section.rows.length);
}

export function activeWorkLines(sections: readonly ActiveSection[]): readonly string[] {
  if (!sections.length) return [tr("Non c'è niente in corso.", "Nothing is running.")];
  return sections.flatMap((section, index) => [
    ...(index ? [""] : []),
    `${section.title} (${section.rows.length}) · ${section.command}`,
    ...section.rows.map((item) => `  ${item.label}${item.detail ? " · " + item.detail : ""}`),
  ]);
}
