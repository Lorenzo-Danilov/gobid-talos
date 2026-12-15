import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { processAlive } from "../src/core/process-alive.js";

test("processAlive accepts only positive integer pids", () => {
  for (const pid of [0, -1, -process.pid, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(processAlive(pid), false, String(pid));
});

test("processAlive sees the current process and not an exited one", () => {
  assert.equal(processAlive(process.pid), true);
  const child = spawnSync(process.execPath, ["-e", "0"]);
  assert.equal(child.status, 0);
  assert.equal(processAlive(child.pid ?? 0), false);
});
