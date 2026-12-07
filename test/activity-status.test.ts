import { test } from "node:test";
import assert from "node:assert/strict";
import {
  beginActivity,
  activeActivity,
  isActivityActive,
  activeActivities,
  __resetActivities,
} from "../src/gobidgroup/activity-status.js";

test("activity-status: begin attiva, end disattiva", () => {
  __resetActivities();
  assert.equal(isActivityActive("improve"), false);
  const end = beginActivity("improve", "auto-miglioramento");
  assert.equal(isActivityActive("improve"), true);
  const a = activeActivity("improve");
  assert.equal(a?.label, "auto-miglioramento");
  assert.equal(a?.count, 1);
  end();
  assert.equal(isActivityActive("improve"), false);
  assert.equal(activeActivity("improve"), null);
});

test("activity-status: end e' idempotente", () => {
  __resetActivities();
  const end = beginActivity("x");
  end();
  end();
  assert.equal(isActivityActive("x"), false);
});

test("activity-status: attivazioni multiple si contano, since stabile", () => {
  __resetActivities();
  const e1 = beginActivity("improve", "a");
  const since1 = activeActivity("improve")!.since;
  const e2 = beginActivity("improve", "b");
  const snap = activeActivity("improve")!;
  assert.equal(snap.count, 2);
  assert.equal(snap.since, since1, "il since resta quello della prima attivazione");
  assert.equal(snap.label, "a", "la prima label vince");
  e1();
  assert.equal(isActivityActive("improve"), true, "ancora viva: un token resta");
  e2();
  assert.equal(isActivityActive("improve"), false);
});

test("activity-status: activeActivities elenca solo le vive", () => {
  __resetActivities();
  const e = beginActivity("improve");
  beginActivity("compile");
  const all = activeActivities();
  assert.equal(all.length, 2);
  e();
  assert.deepEqual(activeActivities().map((a) => a.id), ["compile"]);
});

test("activity-status: id vuoto -> no-op", () => {
  __resetActivities();
  const end = beginActivity("   ");
  end();
  assert.equal(activeActivities().length, 0);
});
