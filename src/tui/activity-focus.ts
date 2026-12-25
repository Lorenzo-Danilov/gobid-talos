interface TaskList { readonly tasks: readonly { readonly status: string }[] }

export function isActivityGroupDone(group: TaskList): boolean {
  return group.tasks.length > 0 && group.tasks.every(task => task.status === "completed");
}

export function currentActivityGroups<Group extends TaskList>(groups: readonly Group[]): readonly Group[] {
  const planned = groups.filter(group => group.tasks.length);
  const open = planned.filter(group => !isActivityGroupDone(group));
  if (open.length) return open;
  const last = planned.at(-1);
  return last ? [last] : [];
}
