import { test } from "node:test";
import assert from "node:assert/strict";
import { currentActivityGroups, isActivityGroupDone } from "../src/tui/activity-focus.js";
import type { ActivityGroup } from "../src/tui/activity-screen.js";

const group = (title: string, ...statuses: string[]): ActivityGroup =>
  ({ title, tasks: statuses.map((status, index) => ({ id: `T${index + 1}`, title: `${title} ${index + 1}`, status })) } as unknown as ActivityGroup);

test("a finished list is hidden as soon as another list is open, so the counter only covers the current list", () => {
  const old = group("Evidenze", ...Array(9).fill("completed"));
  const current = group("Struttura Excel", "pending", "pending", "pending", "pending");
  const shown = currentActivityGroups([old, current]);
  assert.deepEqual(shown.map(item => item.title), ["Struttura Excel"]);
  const tasks = shown.flatMap(item => item.tasks);
  assert.equal(`${tasks.filter(task => task.status === "completed").length}/${tasks.length}`, "0/4");
});

test("when every list is finished the last one stays visible; failed or suspended tasks keep a list open", () => {
  const first = group("A", "completed"), second = group("B", "completed", "completed");
  assert.deepEqual(currentActivityGroups([first, second]).map(item => item.title), ["B"]);
  const failed = group("C", "completed", "failed"), suspended = group("D", "suspended");
  assert.deepEqual(currentActivityGroups([first, failed, suspended]).map(item => item.title), ["C", "D"]);
  assert.equal(isActivityGroupDone(group("E")), false);
  assert.deepEqual(currentActivityGroups([group("E")]), []);
  assert.deepEqual(currentActivityGroups([]), []);
});
