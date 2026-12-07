import { test } from "node:test";
import assert from "node:assert/strict";
import { createModClock } from "../src/plugins/mod-clock.js";
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
test("plugin clocks cancel sleepers and recurring timers when unloaded", async () => {
  const lifetime = new AbortController(), clock = createModClock(lifetime.signal, assert.fail);
  let ticks = 0; const recurring = clock.every(2, () => { ticks++; });
  await clock.sleep(12); assert.ok(ticks > 0);
  recurring.cancel(); const stopped = ticks; await wait(8); assert.equal(ticks, stopped);
  let fired = false; clock.after(20, () => { fired = true; });
  const sleeping = clock.sleep(1000); lifetime.abort(new Error("Plugin unloaded"));
  await assert.rejects(sleeping, /unloaded/); await wait(25); assert.equal(fired, false);
  await assert.rejects(clock.sleep(1), /unloaded/); assert.throws(() => clock.after(1, () => {}), /unloaded/);
});
test("hook cancellation, resource limits and callback failures are bounded", async () => {
  const lifetime = new AbortController(), errors: unknown[] = [], clock = createModClock(lifetime.signal, error => errors.push(error));
  const hook = new AbortController(), sleeping = clock.sleep(1000, { signal: hook.signal }); hook.abort(new Error("Hook stopped"));
  await assert.rejects(sleeping, /Hook stopped/);
  clock.after(0, async () => { throw new Error("Timer error"); }); await wait(10); assert.equal(errors.length, 1);
  for (const invalid of [-1, NaN, Infinity, 1.5]) assert.throws(() => clock.after(invalid, () => {}));
  assert.throws(() => clock.every(0, () => {}));
  const handles = Array.from({ length: 128 }, () => clock.after(1000, () => {}));
  assert.throws(() => clock.after(1, () => {}), /128/);
  for (const handle of handles) handle.cancel(); await clock.sleep(0); lifetime.abort();
});
