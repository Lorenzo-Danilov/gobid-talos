import { test } from "node:test";
import assert from "node:assert/strict";
import { RenderCoalescer } from "../src/tui/render-coalescer.js";

function enabled(coalescer: RenderCoalescer): RenderCoalescer { coalescer.enabled = true; return coalescer; }

function clock() {
  let now = 0;
  const timers: { run: () => void; at: number }[] = [];
  return { advance: (ms: number) => { now += ms; for (const timer of timers.splice(0).filter(t => { if (t.at <= now) return true; timers.push(t); return false; })) timer.run(); },
    options: { now: () => now, setTimer: (run: () => void, ms: number) => { const timer = { run, at: now + ms }; timers.push(timer); return timer as never; },
      clearTimer: (timer: unknown) => { const index = timers.indexOf(timer as never); if (index >= 0) timers.splice(index, 1); } },
    set: (value: number) => { now = value; }, timers };
}

test("renders stay synchronous until the live terminal enables coalescing", () => {
  const c = clock(), coalescer = new RenderCoalescer({ ...c.options, heavyMs: 4, frameMs: 33 });
  coalescer.measure(() => c.advance(50));
  assert.equal(coalescer.defer(false, () => {}), false);
  assert.equal(c.timers.length, 0);
});

test("cheap renders always run immediately", () => {
  const c = clock(), coalescer = enabled(new RenderCoalescer({ ...c.options, heavyMs: 4, frameMs: 33 }));
  let runs = 0;
  for (let i = 0; i < 10; i++) {
    assert.equal(coalescer.defer(false, () => runs++), false);
    coalescer.measure(() => c.set(c.options.now() + 1));
  }
  assert.equal(c.timers.length, 0);
});

test("expensive renders in the same frame collapse into one trailing render", () => {
  const c = clock(), coalescer = enabled(new RenderCoalescer({ ...c.options, heavyMs: 4, frameMs: 33 }));
  coalescer.measure(() => c.advance(10));
  let trailing = 0;
  for (let i = 0; i < 50; i++) assert.equal(coalescer.defer(false, () => trailing++), true);
  assert.equal(c.timers.length, 1);
  assert.equal(coalescer.pending, true);
  c.advance(40);
  assert.equal(trailing, 1);
  assert.equal(coalescer.defer(false, () => trailing++), false, "a frame later renders run directly");
});

test("forced renders and cancellation are never delayed", () => {
  const c = clock(), coalescer = enabled(new RenderCoalescer({ ...c.options, heavyMs: 4, frameMs: 33 }));
  coalescer.measure(() => c.advance(10));
  assert.equal(coalescer.defer(true, () => {}), false);
  let trailing = 0;
  coalescer.defer(false, () => trailing++);
  coalescer.measure(() => {});
  assert.equal(c.timers.length, 0, "a direct render cancels the pending one");
  coalescer.measure(() => c.advance(10));
  coalescer.defer(false, () => trailing++);
  coalescer.cancel();
  c.advance(100);
  assert.equal(trailing, 0);
});
