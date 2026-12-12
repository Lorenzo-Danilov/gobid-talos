import { test } from "node:test";
import assert from "node:assert/strict";

import { createDeferredQueue } from "../src/gobidgroup/code-graph-queue.js";

function manualScheduler(): { readonly schedule: (task: () => void) => void; readonly tick: () => boolean; readonly armed: () => number } {
  const tasks: (() => void)[] = [];
  return {
    schedule: (task) => {
      tasks.push(task);
    },
    tick: () => {
      const task = tasks.shift();
      if (!task) return false;
      task();
      return true;
    },
    armed: () => tasks.length,
  };
}

test("coda differita: push non esegue nulla e ogni tick lavora un solo elemento", () => {
  const scheduler = manualScheduler();
  const seen: string[] = [];
  const queue = createDeferredQueue<string>((item) => seen.push(item), { limit: 8, schedule: scheduler.schedule });

  queue.push("a", "A");
  queue.push("b", "B");
  queue.push("c", "C");
  assert.deepEqual(seen, []);
  assert.equal(scheduler.armed(), 1);

  scheduler.tick();
  assert.deepEqual(seen, ["A"]);
  assert.equal(queue.size(), 2);
  scheduler.tick();
  scheduler.tick();
  assert.deepEqual(seen, ["A", "B", "C"]);
  assert.equal(scheduler.tick(), false);
});

test("coda differita: la stessa chiave tiene solo l'ultimo elemento al posto originale", () => {
  const scheduler = manualScheduler();
  const seen: string[] = [];
  const queue = createDeferredQueue<string>((item) => seen.push(item), { limit: 8, schedule: scheduler.schedule });

  queue.push("file", "prima");
  queue.push("altro", "altro");
  queue.push("file", "ultima");
  assert.equal(queue.size(), 2);
  queue.flush();
  assert.deepEqual(seen, ["ultima", "altro"]);
});

test("coda differita: oltre il limite scarta i piu' vecchi", () => {
  const scheduler = manualScheduler();
  const seen: number[] = [];
  const queue = createDeferredQueue<number>((item) => seen.push(item), { limit: 3, schedule: scheduler.schedule });

  for (let i = 0; i < 10; i++) queue.push(`k${i}`, i);
  assert.equal(queue.size(), 3);
  queue.flush();
  assert.deepEqual(seen, [7, 8, 9]);
});

test("coda differita: un errore non ferma gli elementi successivi e clear svuota", () => {
  const scheduler = manualScheduler();
  const seen: string[] = [];
  const queue = createDeferredQueue<string>((item) => {
    if (item === "boom") throw new Error("boom");
    seen.push(item);
  }, { limit: 8, schedule: scheduler.schedule });

  queue.push("a", "boom");
  queue.push("b", "ok");
  while (scheduler.tick()) continue;
  assert.deepEqual(seen, ["ok"]);

  queue.push("c", "perso");
  queue.clear();
  while (scheduler.tick()) continue;
  assert.deepEqual(seen, ["ok"]);
  assert.equal(queue.size(), 0);
});

test("coda differita: senza scheduler usa setImmediate e non blocca il chiamante", async () => {
  const seen: string[] = [];
  const queue = createDeferredQueue<string>((item) => seen.push(item), { limit: 8 });

  queue.push("a", "A");
  queue.push("b", "B");
  assert.deepEqual(seen, []);
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(seen, ["A"]);
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(seen, ["A", "B"]);
});
