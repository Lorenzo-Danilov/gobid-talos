import { existsSync } from "node:fs";
import { join } from "node:path";
import type { MemoryEvent } from "./memory-store.js";
import { GobidGroupPlanStore, type CastlePlan } from "./plan-store.js";

export function loadContextPlan(sessionDir: string, scopeId: string): readonly CastlePlan[] | null {
  if (!existsSync(join(sessionDir, `${scopeId}.castle.json`))) return null;
  try {
    return GobidGroupPlanStore.open(sessionDir, scopeId, { strict: true }).castles();
  } catch {
    return null;
  }
}

const STATE_EVENTS: ReadonlySet<string> = new Set([
  "plan.castle.set", "plan.task.marked", "plan.task.evidence", "plan.tasks.added", "plan.after.set", "plan.cleared",
]);

export function projectPlanEvents(
  events: readonly MemoryEvent[],
  currentPlan: readonly CastlePlan[] | null,
): readonly MemoryEvent[] {
  let clearedAt = -1;
  for (let i = 0; i < events.length; i++) {
    if (events[i]?.domain === "plan" && events[i]?.type === "plan.cleared") clearedAt = i;
  }
  return events.map((event, index) => {
    if (event.domain !== "plan" || !STATE_EVENTS.has(event.type)) return event;
    if (currentPlan !== null || index < clearedAt) {
      return { ...event, payload: { ...event.payload, status: "archived" } };
    }
    if (event.type === "plan.cleared") return event;
    return {
      ...event,
      summary: `[cronologia; stato corrente non verificato] ${event.summary}`,
      body: `[CRONOLOGIA_PIANO: stato corrente non verificato]\n${event.body}`,
    };
  });
}
