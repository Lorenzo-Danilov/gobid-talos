import { test } from "node:test";
import assert from "node:assert/strict";
import { sleepContext, sleepLength } from "../src/core/sleep-context.js";
import { SleepWatch, awakeTimeout, sleepsDuring, type SleepWatchOptions } from "../src/core/sleep-watch.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { sleepNotice } from "../src/tui/sleep-notice.js";

const HOUR = 3_600_000;
function clocks(options: SleepWatchOptions) {
  const at = { wall: 1_000_000, mono: 0, cpu: 0 };
  const watch = new SleepWatch({ wall: () => at.wall, mono: () => at.mono, cpu: () => at.cpu, ...options });
  watch.start();
  const pass = (wall: number, mono: number, cpu = 0): number => {
    at.wall += wall; at.mono += mono; at.cpu += cpu;
    const before = watch.since(0).length;
    watch.check();
    return watch.since(0).length - before;
  };
  return { at, watch, pass };
}

test("where the steady clock stops, a sleep is the time only the wall clock saw", () => {
  const { at, watch, pass } = clocks({ clockStops: true, clockRuns: false });
  assert.equal(pass(5000, 5000), 0);
  assert.equal(pass(3 * HOUR + 5000, 5000), 1);
  assert.deepEqual(watch.since(0), [{ from: at.wall - 3 * HOUR, to: at.wall }]);
  assert.equal(pass(10 * 60_000, 10 * 60_000), 0, "a paused or blocked program is not a sleeping computer");
  assert.equal(pass(30_000, 5000), 0, "a small clock correction is ignored");
  assert.equal(pass(-HOUR, 5000), 0, "a clock moved back is ignored");
});

test("where the steady clock keeps running, a sleep is a long silence without work", () => {
  const { watch, pass } = clocks({ clockStops: false, clockRuns: true });
  assert.equal(pass(5100, 5100), 0);
  assert.equal(pass(2 * HOUR, 2 * HOUR), 1);
  assert.equal(pass(5 * 60_000, 5 * 60_000, 4.9 * 60_000), 0, "a busy program is not asleep");
  assert.equal(pass(HOUR, 5000), 0, "a clock moved forward by hand is not a sleep");
  assert.equal(watch.since(0).length, 1);
});

test("sleep is taken out of the elapsed time and announced once", () => {
  const { at, watch, pass } = clocks({ clockStops: true, clockRuns: false });
  const seen: number[] = [], stop = watch.onWake(span => { seen.push(span.to - span.from); });
  const started = at.wall;
  pass(5000, 5000);
  pass(HOUR + 2000, 2000);
  assert.equal(watch.sleptSince(started), HOUR);
  assert.equal(watch.awakeSince(started), 7000);
  assert.equal(watch.sleptSince(at.wall - HOUR / 2), HOUR / 2);
  stop();
  pass(HOUR, 0);
  assert.deepEqual(seen, [HOUR]);
});

test("a time limit that expires because of a sleep gets back the time it lost", async () => {
  let jump = 0;
  const watch = new SleepWatch({ wall: () => Date.now() + jump, clockStops: true, clockRuns: false });
  const started = Date.now();
  const ended = new Promise<number>(resolve => { awakeTimeout(() => resolve(Date.now() - started), 1200, watch); });
  setTimeout(() => { jump = HOUR; watch.check(); watch.record({ from: started + HOUR, to: started + HOUR + 1150 }); }, 20);
  assert.ok(await ended >= 2200);
  const plain = Date.now();
  await new Promise<void>(resolve => { awakeTimeout(resolve, 30, new SleepWatch()); });
  assert.ok(Date.now() - plain < 1000);
  const stopped = awakeTimeout(() => assert.fail("cleared"), 10, watch);
  stopped.clear();
  await new Promise(resolve => setTimeout(resolve, 30));
});

test("a conversation only knows the sleeps that happened while it was open", () => {
  const { watch, pass } = clocks({ clockStops: true, clockRuns: false });
  const first = {}, second = {};
  assert.deepEqual(sleepsDuring(first, watch), []);
  pass(HOUR, 0);
  assert.equal(sleepsDuring(first, watch).length, 1);
  assert.deepEqual(sleepsDuring(second, watch), []);
});

test("the model reads when and how long, the chat reads it in every language", () => {
  assert.deepEqual([61_000, 45 * 60_000, 2 * HOUR, 2 * HOUR + 50 * 60_000, 27 * HOUR].map(sleepLength), ["1 min", "45 min", "2 h", "2 h 50 min", "27 h"]);
  assert.equal(sleepContext([]), "");
  const evening = new Date(2026, 11, 25, 23, 10).getTime();
  const one = sleepContext([{ from: evening, to: evening + 2 * HOUR }]);
  assert.match(one, /^\[TALOS_SLEEP\]\n@sospensione\[2026-12-25 23:10\]: computer sospeso per circa 2 h, ripreso alle 01:10 del 2026-12-26\n/);
  assert.doesNotMatch(one, /totale/);
  const many = sleepContext(Array.from({ length: 7 }, (_, i) => ({ from: evening + i * 3 * HOUR, to: evening + i * 3 * HOUR + HOUR })));
  assert.equal(many.split("computer sospeso").length - 1, 5);
  assert.match(many, /@sospensione\[totale\]: 7 sospensioni in questa conversazione, circa 7 h/);
  const original = getLanguage();
  try {
    for (const [language, words] of [["it", "Il PC è stato sospeso per 2 h 50 min"], ["en", "Your computer was asleep for 2 h 50 min"], ["es", "El equipo ha estado suspendido 2 h 50 min"], ["de", "Der Computer war 2 h 50 min im Ruhezustand"]] as const) {
      setLanguage(language);
      assert.ok(sleepNotice(2 * HOUR + 50 * 60_000, 100).includes(words), language);
      assert.ok(sleepNotice(HOUR, 30).trim().split("\n").every(row => row.trim().length <= 26));
    }
  } finally { setLanguage(original); }
});
