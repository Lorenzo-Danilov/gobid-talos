import type { GobidGroupTaskStatus } from "../gobidgroup/runtime.js";
import { tr } from "./i18n.js";

export const taskCountLabel = (count: number): string => count === 1 ? tr("1 attività", "1 task") : tr("{count} attività", "{count} tasks", { count });

export function taskActivityLabel(task: string, status: "running" | "completed" | "failed"): string {
  if (status === "running") return tr("attività {task} avviata", "task {task} started", { task });
  if (status === "failed") return tr("attività {task} non riuscita", "task {task} failed", { task });
  return tr("attività {task} completata", "task {task} completed", { task });
}

export const TASK_STATUS_LABELS: Readonly<Record<GobidGroupTaskStatus, string>> = {
  get pending() { return tr("da fare", "pending"); },
  get running() { return tr("in corso", "running"); },
  get completed() { return tr("completata", "completed"); },
  get failed() { return tr("fallita", "failed"); },
  get suspended() { return tr("sospesa", "suspended"); },
};
