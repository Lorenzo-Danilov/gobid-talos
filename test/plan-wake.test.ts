import { test } from "node:test";
import assert from "node:assert/strict";
import { PlanWakeTracker, planWakeContext } from "../src/core/plan-wake.js";

test("each wake without progress counts toward the stall limit", () => {
  const tracker = new PlanWakeTracker(2);
  assert.equal(tracker.decide(3).wake, true);
  assert.equal(tracker.decide(3).wake, true);
  assert.equal(tracker.decide(3).wake, false);
});

test("completing or suspending a task resets the stall count", () => {
  const tracker = new PlanWakeTracker(1);
  assert.equal(tracker.decide(5).wake, true);
  assert.equal(tracker.decide(4).wake, true);
  assert.equal(tracker.decide(3).wake, true);
  assert.equal(tracker.decide(3).wake, false);
});

test("a total limit bounds wakes even while progress continues", () => {
  const tracker = new PlanWakeTracker(1, 3);
  assert.deepEqual([10, 9, 8, 7].map(open => tracker.decide(open).wake), [true, true, true, false]);
});

test("a zero stall limit never wakes", () => {
  assert.equal(new PlanWakeTracker(0).decide(2).wake, false);
});

test("the wake context lists open tasks and names the suspend command", () => {
  const text = planWakeContext([{ ref: "mod-cc/T03", title: "Punti di disegno", status: "pending" }]);
  assert.match(text, /TALOS_PLAN_WAKE/);
  assert.match(text, /mod-cc\/T03 \(pending\): Punti di disegno/);
  assert.match(text, /status="suspended"/);
});
