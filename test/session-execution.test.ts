import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionExecution } from "../src/core/session-execution.js";

test("session execution serializes external callers, admits owned nested turns and skips cancelled waiters", async () => {
  const execution = new SessionExecution(), lifetime = new AbortController(), cancelled = new AbortController(), calls: string[] = [];
  let enter!: () => void, release!: () => void;
  const ready = new Promise<void>(resolve => { enter = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
  const first = execution.run(async () => { calls.push("first"); enter(); await wait; await execution.run(async () => { calls.push("nested"); }, lifetime.signal); }, lifetime.signal);
  await ready;
  assert.equal(await execution.tryRun(async () => { throw new Error("must wait"); }, lifetime.signal), false);
  const skipped = execution.run(async () => { calls.push("cancelled"); }, cancelled.signal), rejected = assert.rejects(skipped);
  const last = execution.run(async () => { calls.push("last"); }, lifetime.signal);
  cancelled.abort(); await rejected; release(); await first; await last;
  assert.deepEqual(calls, ["first", "nested", "last"]);
});

test("callbacks retained after a turn do not reuse its expired admission lease", async () => {
  const execution = new SessionExecution(), signal = new AbortController().signal, calls: string[] = [];
  let retained!: () => Promise<void>;
  await execution.run(async () => {
    const { AsyncResource } = await import("node:async_hooks");
    retained = AsyncResource.bind(() => execution.run(async () => { calls.push("retained"); }, signal));
  }, signal);
  let release!: () => void, enter!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { enter = resolve; });
  const current = execution.run(async () => { enter(); await gate; calls.push("current"); }, signal); await ready;
  const delayed = retained(); await Promise.resolve(); assert.deepEqual(calls, []);
  release(); await current; await delayed; assert.deepEqual(calls, ["current", "retained"]);
});
