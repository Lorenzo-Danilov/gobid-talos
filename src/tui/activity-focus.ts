import type { ActivityGroup } from "./activity-screen.js";

export function isActivityGroupDone(group: ActivityGroup): boolean {
  return group.tasks.length > 0 && group.tasks.every(task => task.status === "completed");
}

export function currentActivityGroups(groups: readonly ActivityGroup[]): readonly ActivityGroup[] {
  const planned = groups.filter(group => group.tasks.length);
  const open = planned.filter(group => !isActivityGroupDone(group));
  if (open.length) return open;
  const last = planned.at(-1);
  return last ? [last] : [];
}
