import { test } from "node:test";
import assert from "node:assert/strict";
import { runtimeEnvironmentView } from "../src/core/runtime-environment.js";
import { WindowsChannel } from "../src/core/windows-channel.js";

function channel(alive: readonly string[], current?: string) {
  const env: NodeJS.ProcessEnv = current ? { WSL_INTEROP: current } : {}, asked: string[] = [];
  let clock = 0;
  const windows = new WindowsChannel(env, { answers: async name => { asked.push(name); return alive.includes(name); }, channels: async () => ["a", "b", "c"], now: () => clock });
  return { env, asked, windows, wait: (ms: number) => { clock += ms; } };
}

test("a working channel is kept and trusted for a minute", async () => {
  const f = channel(["a", "b"], "a");
  assert.equal(await f.windows.ready(), true); assert.equal(await f.windows.ready(), true);
  assert.equal(f.env["WSL_INTEROP"], "a"); assert.deepEqual(f.asked, ["a"]);
  f.wait(61_000); await f.windows.ready(); assert.deepEqual(f.asked, ["a", "a"]);
});

test("a dead channel is replaced by one that answers", async () => {
  const f = channel(["c"], "a");
  assert.deepEqual(await Promise.all([f.windows.ready(), f.windows.ready()]), [true, true]);
  assert.equal(f.env["WSL_INTEROP"], "c"); assert.deepEqual(f.asked, ["a", "b", "c"]);
});

test("without any working channel nothing changes and the next use looks again", async () => {
  const f = channel([], "a");
  assert.equal(await f.windows.ready(), false); assert.equal(f.env["WSL_INTEROP"], "a");
  await f.windows.ready(); assert.equal(f.asked.length, 6);
});

test("a session started without a channel takes a working one", async () => {
  const f = channel(["b"]);
  assert.equal(await f.windows.ready(), true); assert.equal(f.env["WSL_INTEROP"], "b");
});

test("the copy of the environment used by commands follows the repaired channel", async () => {
  const f = channel(["b"], "a"), commands = { WSL_INTEROP: "a" }, later = { WSL_INTEROP: "a" }, view = runtimeEnvironmentView({ WSL_INTEROP: "a" });
  assert.equal(await f.windows.ready(commands), true); assert.equal(commands.WSL_INTEROP, "b"); assert.equal(f.env["WSL_INTEROP"], "b");
  assert.equal(await f.windows.ready(later), true); assert.equal(later.WSL_INTEROP, "b"); assert.deepEqual(f.asked, ["a", "b", "c"]);
  assert.equal(await f.windows.ready(view), true); assert.equal(view["WSL_INTEROP"], "a");
  const dead = channel([], "a"), kept = { WSL_INTEROP: "a" };
  assert.equal(await dead.windows.ready(kept), false); assert.equal(kept.WSL_INTEROP, "a");
});
