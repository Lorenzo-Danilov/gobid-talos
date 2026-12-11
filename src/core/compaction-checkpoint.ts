import type { PiConfig } from "./config.js";
import type { Message } from "./types.js";
import { GobidGroupPlanStore, type PlanTask } from "../gobidgroup/plan-store.js";
import { hasTaskEvidence } from "../gobidgroup/plan-progress.js";

export interface CheckpointTask extends PlanTask { readonly ref: string }

export function checkpointTasks(config: PiConfig, sessionId: string, owner?: string): readonly CheckpointTask[] | null {
  try {
    const scope = config.planStoreId ?? config.roomStoreId ?? sessionId;
    const group = config.planCastle ?? owner?.trim();
    return GobidGroupPlanStore.open(config.sessionDir, scope, { strict: true }).castles()
      .filter(plan => !group || plan.slug === group)
      .flatMap(plan => plan.tasks
        .filter(task => !config.planTasks?.length || config.planTasks.includes(task.id))
        .map(task => ({ ...task, ref: `${plan.slug}/${task.id}` })));
  } catch { return null; }
}

export function completedWaypoints(
  before: readonly CheckpointTask[], after: readonly CheckpointTask[],
): readonly CheckpointTask[] {
  const previous = new Map(before.map(task => [task.ref, task]));
  return after.filter(task => {
    const old = previous.get(task.ref);
    return task.status === "completed" && hasTaskEvidence(task)
      && (old?.status !== "completed" || old.title !== task.title || !hasTaskEvidence(old));
  });
}

const MAX_STATE_CHARS = 16_000;
const clip = (text: string, max: number): string => text.length <= max ? text : `${text.slice(0, max - 3)}...`;

export function compactionCheckpoint(
  tasks: readonly CheckpointTask[] | null,
  messages: readonly Message[], cutIndex: number,
): string {
  const lines: string[] = [];
  const requestIndex = messages.findLastIndex(message => message.role === "user"
    && !message.content.some(part => part.type === "tool_result"));
  if (requestIndex >= 0 && requestIndex < cutIndex) {
    const request = messages[requestIndex]!.content.filter(part => part.type === "text").map(part => part.text).join("\n");
    if (request) lines.push(`Richiesta utente in corso: ${JSON.stringify(clip(request, 8_000))}`);
  }
  if (tasks?.length) {
    lines.push("Stato del piano al checkpoint; prima di agire verifica lo stato corrente con gobidgroup_status.");
    const priority = { running: 0, failed: 1, pending: 2, suspended: 3, completed: 4 };
    const open = tasks.filter(task => task.status !== "completed")
      .sort((a, b) => priority[a.status] - priority[b.status]);
    const done = tasks.filter(task => task.status === "completed").slice(-8);
    for (const task of [...open, ...done]) {
      const line = JSON.stringify({ ref: task.ref, status: task.status, title: clip(task.title, 180),
        ...(task.evidence?.length ? { evidence: clip(task.evidence.at(-1)!, 240) } : {}),
        ...(task.notes?.length ? { notes: clip(task.notes.slice(-3).join(" | "), 480) } : {}),
      });
      if (lines.join("\n").length + line.length > MAX_STATE_CHARS) {
        lines.push("Altre attivita nel piano persistito: usa gobidgroup_status con paginazione.");
        break;
      }
      lines.push(line);
    }
  }
  return lines.length ? `STATO DI RIPRESA (dati della sessione)\n${lines.join("\n")}` : "";
}
