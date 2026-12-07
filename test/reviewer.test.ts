import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldReview, buildRoomMetricsDigest, buildReviewerPrompt, reviewOptions } from "../src/gobidgroup/reviewer.js";
import type { GobidGroupState, GobidGroupTask } from "../src/gobidgroup/runtime.js";

function task(id: string, status: GobidGroupTask["status"], extra: Partial<GobidGroupTask> = {}): GobidGroupTask {
  return { id, bit: 0, mask: "0x0001", title: `task ${id}`, status, ...extra };
}

function state(tasks: GobidGroupTask[]): GobidGroupState {
  return {
    mode: "sticky",
    goal: "g",
    kingdom: { castles: [{ slug: "master", title: "Demo", maskTarget: "0x00ff", tasks }] },
  };
}

test("reviewer: shouldReview richiede complessita' + fatte + da fare", () => {
  assert.equal(shouldReview(state([task("T01", "completed"), task("T02", "pending")]), 5), false);
  const five = state([
    task("T01", "completed"), task("T02", "completed"), task("T03", "running"),
    task("T04", "pending"), task("T05", "pending"),
  ]);
  assert.equal(shouldReview(five, 5), true);
  const allDone = state([
    task("T01", "completed"), task("T02", "completed"), task("T03", "completed"),
    task("T04", "completed"), task("T05", "completed"),
  ]);
  assert.equal(shouldReview(allDone, 5), false);
});

test("reviewer: il digest riporta token, durata e stanze da fare", () => {
  const s = state([
    task("T01", "completed", { tokens: 3200, ms: 8000, notes: ["scelta X"] }),
    task("T02", "completed", { tokens: 12000, ms: 40000 }),
    task("T03", "pending", { weight: 3 }),
  ]);
  const d = buildRoomMetricsDigest(s);
  assert.match(d, /fatta T01/);
  assert.match(d, /↓3.2k/);
  assert.match(d, /da_fare T03/);
  assert.match(d, /piu' costosa T02/);
});

test("reviewer: il prompt vieta di rifare/marcare e consente addrooms/note/skill", () => {
  const p = buildReviewerPrompt("DIGEST");
  assert.match(p, /gobidgroup_addtasks/);
  assert.match(p, /gobidgroup_note/);
  assert.match(p, /NON marcare/);
  assert.match(p, /DIGEST/);
});

test("reviewer: reviewOptions legge env", () => {
  assert.equal(reviewOptions({ TALOS_REVIEWER: "off" } as NodeJS.ProcessEnv).enabled, false);
  assert.equal(reviewOptions({} as NodeJS.ProcessEnv).enabled, true);
  assert.equal(reviewOptions({ TALOS_REVIEWER_MIN_ROOMS: "8" } as NodeJS.ProcessEnv).minRooms, 8);
});
