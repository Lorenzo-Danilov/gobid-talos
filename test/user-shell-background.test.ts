import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { BackgroundManager } from "../src/core/background.js";
import { runUserShell } from "../src/core/user-shell.js";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const skip = process.platform === "win32";

test("shell utente: Ctrl+B sposta in background un comando che non finisce mai, e il processo resta vivo", { skip }, async () => {
  const manager = new BackgroundManager();
  const run = runUserShell({ command: "echo pronto; sleep 30", cwd: tmpdir(), signal: new AbortController().signal,
    track: { manager, sessionId: "s1" } });
  await wait(300);
  assert.equal(manager.hasForeground("s1"), true);
  const task = manager.requestBackground("s1");
  assert.ok(task);
  const result = await run;
  assert.equal(result.backgrounded, task.id);
  assert.match(result.stdout, /pronto/);
  const snap = manager.snapshots("s1").find((t) => t.id === task.id)!;
  assert.equal(snap.status, "running");
  assert.equal(snap.placement, "background");
  assert.equal(snap.deadlineAt, undefined, "lanciato dall'utente: nessun limite di tempo");
  assert.equal(manager.kill(task.id), true);
  assert.equal(manager.get(task.id)?.status, "killed");
});

test("shell utente: allo scadere del timeout va in background invece di essere ucciso", { skip }, async () => {
  const manager = new BackgroundManager();
  const result = await runUserShell({ command: "sleep 30", cwd: tmpdir(), signal: new AbortController().signal, timeoutMs: 200,
    track: { manager, sessionId: "s2" } });
  assert.ok(result.backgrounded);
  assert.equal(result.timedOut, false);
  assert.equal(manager.get(result.backgrounded!)?.status, "running");
  manager.kill(result.backgrounded!);
});

test("shell utente: un comando che finisce chiude anche il suo processo", { skip }, async () => {
  const manager = new BackgroundManager();
  const result = await runUserShell({ command: "echo fatto", cwd: tmpdir(), signal: new AbortController().signal, track: { manager, sessionId: "s3" } });
  assert.equal(result.backgrounded, undefined);
  assert.equal(result.exitCode, 0);
  const [t] = manager.snapshots("s3");
  assert.equal(t?.status, "done");
  assert.equal(manager.hasForeground("s3"), false);
});

test("shell utente: Esc interrompe anche il comando registrato", { skip }, async () => {
  const manager = new BackgroundManager();
  const stop = new AbortController();
  const run = runUserShell({ command: "sleep 30", cwd: tmpdir(), signal: stop.signal, track: { manager, sessionId: "s4" } });
  await wait(200);
  stop.abort();
  const result = await run;
  assert.equal(result.aborted, true);
  await wait(100);
  assert.equal(manager.snapshots("s4")[0]?.status, "killed");
});
