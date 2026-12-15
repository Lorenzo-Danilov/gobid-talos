import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { autoUpdateRunning, claimAutoUpdate, releaseAutoUpdate, scheduleAutoUpdate, takeAutoUpdateResult, waitForExit, writeAutoUpdateResult } from "../src/core/update-auto.js";
import { processAlive } from "../src/core/process-alive.js";

function configDir(t: TestContext): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), "talos update auto "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { TALOS_CONFIG_DIR: dir };
}

test("only one automatic update can hold the lock while its process is alive", t => {
  const env = configDir(t);
  const alive = new Set([100]);
  const isAlive = (pid: number) => alive.has(pid);
  assert.equal(claimAutoUpdate(env, 100, isAlive), true);
  assert.equal(autoUpdateRunning(env, isAlive), true);
  assert.equal(claimAutoUpdate(env, 200, isAlive), false);
  alive.delete(100);
  assert.equal(claimAutoUpdate(env, 200, isAlive), true);
  releaseAutoUpdate(env, 100);
  assert.ok(existsSync(join(env.TALOS_CONFIG_DIR!, "update-auto.lock")), "another owner keeps its lock");
  releaseAutoUpdate(env, 200);
  assert.equal(autoUpdateRunning(env, isAlive), false);
  assert.equal(processAlive(process.pid), true);
  assert.equal(processAlive(-1), false);
});

test("the result of an automatic update is read once and invalid records are dropped", t => {
  const env = configDir(t);
  writeAutoUpdateResult(env, { version: "0.2.0", ok: false, reason: "install", at: 5 });
  assert.deepEqual(takeAutoUpdateResult(env), { version: "0.2.0", ok: false, reason: "install", at: 5 });
  assert.equal(takeAutoUpdateResult(env), null);
  writeFileSync(join(env.TALOS_CONFIG_DIR!, "update-result.json"), JSON.stringify({ version: "$(rm)", ok: true, at: 1 }));
  assert.equal(takeAutoUpdateResult(env), null);
});

test("the worker waits for the session to exit and gives up after the limit", async () => {
  let checks = 0;
  assert.equal(await waitForExit(1, { alive: () => ++checks < 3, sleep: async () => {}, intervalMs: 10 }), true);
  assert.equal(checks, 3);
  assert.equal(await waitForExit(1, { alive: () => true, sleep: async () => {}, intervalMs: 10, maxWaitMs: 30 }), false);
});

test("scheduling starts one detached worker that waits for this session and logs to the config folder", t => {
  const env = configDir(t);
  const spawned: { command: string; args: readonly string[]; options: Record<string, unknown> }[] = [];
  const spawnWorker = ((command: string, args: readonly string[], options: Record<string, unknown>) => {
    spawned.push({ command, args, options });
    return Object.assign(new EventEmitter(), { unref: () => {} });
  }) as never;
  assert.equal(scheduleAutoUpdate(env, { entry: "/opt/talos/dist/index.js", parentPid: 4242, spawnWorker }), true);
  assert.deepEqual(spawned[0]!.args, ["/opt/talos/dist/index.js", "update", "--after", "4242"]);
  assert.equal(spawned[0]!.options.detached, true);
  assert.equal((spawned[0]!.options.env as NodeJS.ProcessEnv).TALOS_UPDATE_WORKER, "1");
  assert.ok(existsSync(join(env.TALOS_CONFIG_DIR!, "update.log")));
  writeFileSync(join(env.TALOS_CONFIG_DIR!, "update-auto.lock"), String(process.pid));
  assert.equal(scheduleAutoUpdate(env, { entry: "/opt/talos/dist/index.js", parentPid: 4242, spawnWorker }), false);
  assert.equal(spawned.length, 1);
  assert.equal(readFileSync(join(env.TALOS_CONFIG_DIR!, "update-auto.lock"), "utf8"), String(process.pid));
});

test("a stale lock from a dead process is taken over atomically and a live owner keeps it", t => {
  const env = configDir(t);
  writeFileSync(join(env.TALOS_CONFIG_DIR!, "update-auto.lock"), "999999\n");
  assert.equal(claimAutoUpdate(env, 7, pid => pid === 7), true);
  assert.equal(readFileSync(join(env.TALOS_CONFIG_DIR!, "update-auto.lock"), "utf8").trim(), "7");
  assert.equal(claimAutoUpdate(env, 8, pid => pid === 7 || pid === 8), false);
  assert.equal(claimAutoUpdate(env, 7, pid => pid === 7), true, "the owner can claim again");
});

test("concurrent processes never both win the automatic update lock", async t => {
  const env = configDir(t);
  const entry = new URL("../src/core/update-auto.ts", import.meta.url).pathname;
  const at = Date.now() + 700;
  const code = `import { claimAutoUpdate } from ${JSON.stringify(entry)}; const at=${at}; while (Date.now() < at) {}
    console.log(claimAutoUpdate({ TALOS_CONFIG_DIR: ${JSON.stringify(env.TALOS_CONFIG_DIR)} }, process.pid) ? "WIN" : "LOSE"); setTimeout(() => {}, 1500);`;
  const script = join(env.TALOS_CONFIG_DIR!, "claim.ts");
  writeFileSync(script, code);
  const results = await Promise.all(Array.from({ length: 12 }, () => new Promise<string>(resolve => {
    const child = spawn("bun", [script], { stdio: ["ignore", "pipe", "ignore"] });
    let text = "";
    child.stdout.on("data", chunk => { text += chunk; });
    child.on("close", () => resolve(text.trim()));
  })));
  assert.equal(results.filter(value => value === "WIN").length, 1, results.join(","));
});
