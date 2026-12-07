import { test } from "node:test";
import assert from "node:assert/strict";
import { BackgroundManager } from "../src/core/background.js";
import { backgroundResultSummary } from "../src/tui/live-output.js";

test("shell output and old saved bg output use the same status summary", () => {
  assert.equal(backgroundResultSummary("shell12 [done · uscita 0] echo ok\nok", 100),
    backgroundResultSummary("bg12 [done · uscita 0] echo ok\nok", 100));
});

test("shell IDs remain controllable through legacy bg references", async () => {
  const manager = new BackgroundManager(), task = manager.createTask("echo ok");
  assert.equal(task.id, "shell1");
  assert.equal(manager.get("bg1"), task);
  manager.markDetached(task.id);
  assert.equal(manager.setBackgroundTimeout("bg1", 0), true);
  const wait = manager.waitForTask("bg1", new AbortController().signal, { timeoutMs: 500 });
  manager.finishTask(task.id, "done", 0);
  await wait;
  assert.equal(manager.get("bg1")?.status, "done");
});

test("background: createTask + appendOutput accumulano stato", () => {
  const m = new BackgroundManager();
  const t = m.createTask("echo ciao");
  assert.equal(t.status, "running");
  m.appendOutput(t.id, "riga1\n");
  m.appendOutput(t.id, "riga2\n");
  assert.equal(m.get(t.id)?.output, "riga1\nriga2\n");
  assert.equal(m.list().length, 0);
  assert.equal(m.running().length, 0);
});

test("background: requestBackground stacca il foreground e marca detached", () => {
  const m = new BackgroundManager();
  const t = m.createTask("sleep 10");
  let backgrounded = false;
  m.setForeground({ taskId: t.id, background: () => { backgrounded = true; } });
  assert.equal(m.hasForeground(), true);
  const out = m.requestBackground();
  assert.equal(backgrounded, true);
  assert.equal(out?.id, t.id);
  assert.equal(out?.detached, true);
  assert.equal(m.hasForeground(), false);
  assert.deepEqual(m.list().map((task) => task.id), [t.id]);
  assert.equal(m.running().length, 1);
  assert.equal(m.requestBackground(), null);
});

test("background: finishTask aggiorna stato e notifica onFinish una sola volta", () => {
  const m = new BackgroundManager();
  const t = m.createTask("ls");
  let fired = 0;
  m.onFinish(() => { fired += 1; });
  m.finishTask(t.id, "done", 0);
  m.finishTask(t.id, "done", 0);
  assert.equal(fired, 1);
  assert.equal(m.get(t.id)?.status, "done");
  assert.equal(m.get(t.id)?.exitCode, 0);
  assert.equal(m.running().length, 0);
});

test("background: kill senza processo vivo ritorna false", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  assert.equal(m.kill(t.id), false);
});

test("background: conserva solo gli ultimi task realmente staccati", () => {
  const m = new BackgroundManager();
  for (let index = 0; index < 24; index += 1) {
    const t = m.createTask(`echo ${index}`);
    m.setForeground({ taskId: t.id, background: () => {} });
    m.requestBackground();
    m.finishTask(t.id, "done", 0);
  }
  assert.equal(m.list().length, 20);
  assert.equal(m.list()[0]?.id, "shell5");
  assert.equal(m.list().at(-1)?.id, "shell24");
});

test("background: scoped detach and cleanup isolate main and sibling sessions", () => {
  const m = new BackgroundManager();
  const detached: string[] = [];
  const tasks = ["main", "one", "two"].map(sessionId => {
    const task = m.createTask(sessionId);
    m.setForeground({ taskId: task.id, sessionId, background: () => detached.push(sessionId) });
    return task;
  });
  assert.equal(m.requestBackground("missing"), null);
  assert.equal(m.requestBackground("one")?.id, tasks[1]!.id);
  assert.deepEqual(detached, ["one"]);
  assert.equal(m.hasForeground("main"), true);
  assert.equal(m.hasForeground("two"), true);
  m.clearForeground(tasks[1]!.id);
  assert.equal(m.hasForeground("two"), true);
  m.clearForeground(tasks[2]!.id);
  assert.equal(m.hasForeground("two"), false);
  assert.equal(m.requestBackground("main")?.id, tasks[0]!.id);
  assert.deepEqual(detached, ["one", "main"]);
  assert.equal(m.hasForeground(), false);
});
