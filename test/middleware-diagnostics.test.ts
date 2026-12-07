import { test } from "node:test";
import assert from "node:assert/strict";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { MiddlewareDiagnostics } from "../src/extensions/middleware-diagnostics.js";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test("only unfinished abandoned hooks remain in diagnostics, without input or output", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let finish!: () => void, effects = 0;
  const task = new Promise<void>(resolve => { finish = resolve; });
  registry.register("event", async () => { await task; return "private-output"; }, {
    plugin: "slow", signal: lifetime.signal, catcher: (input, next) => next(input),
  });
  assert.equal(await registry.dispatch("event", { secret: "private-input" }, async () => { effects++; return "native"; },
    { signal: lifetime.signal, budgetMs: 10 }), "native");
  assert.equal(effects, 1);
  const snapshot = registry.diagnostics();
  assert.equal(snapshot.hooks.length, 1); assert.equal(snapshot.hooks[0]!.reason, "timeout");
  assert.equal(snapshot.hooks[0]!.phase, "handler"); assert.equal(snapshot.hooks[0]!.plugin, "slow");
  assert.ok(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.hooks) && Object.isFrozen(snapshot.hooks[0]));
  assert.doesNotMatch(JSON.stringify(snapshot), /private-input|private-output|secret/);
  finish(); await settle(); assert.deepEqual(registry.diagnostics(), { hooks: [], omitted: 0 });
  assert.equal(effects, 1); lifetime.abort();
});

test("a timed-out recovery is diagnosed separately from its completed handler", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let finish!: () => void;
  registry.register("event", () => { throw Error("private exception"); }, { plugin: "catcher", signal: lifetime.signal,
    catcher: () => new Promise(resolve => { finish = () => resolve("late"); }) });
  assert.equal(await registry.dispatch("event", {}, async () => "native", { signal: lifetime.signal, catchMs: 10 }), "native");
  const hooks = registry.diagnostics().hooks;
  assert.equal(hooks.length, 1); assert.equal(hooks[0]!.phase, "catch"); assert.equal(hooks[0]!.reason, "timeout");
  assert.doesNotMatch(JSON.stringify(hooks), /private exception/);
  finish(); await settle(); assert.equal(registry.diagnostics().hooks.length, 0); lifetime.abort();
});

test("unload and caller cancellation retain their reason until the invocation settles", async () => {
  for (const reason of ["unloaded", "cancelled"] as const) {
    const registry = new MiddlewareRegistry(), lifetime = new AbortController(), caller = new AbortController();
    let finish!: () => void, entered!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    registry.register("event", async () => { entered(); await new Promise<void>(resolve => { finish = resolve; }); },
      { plugin: "pending", signal: lifetime.signal });
    const pending = registry.dispatch("event", {}, async () => "must not run", { signal: caller.signal });
    const rejected = assert.rejects(pending); await ready;
    if (reason === "unloaded") lifetime.abort(); else caller.abort();
    await rejected; assert.equal(registry.diagnostics().hooks[0]!.reason, reason);
    assert.equal(await registry.dispatch("other", {}, async () => "unaffected", { signal: new AbortController().signal }), "unaffected");
    finish(); await settle(); assert.equal(registry.diagnostics().hooks.length, 0); lifetime.abort();
  }
});

test("diagnostic details are bounded while omitted invocations are counted until settlement", async () => {
  const diagnostics = new MiddlewareDiagnostics(1); let first!: () => void, second!: () => void;
  const a = diagnostics.observe(new Promise<void>(resolve => { first = resolve; }), { plugin: "one", event: "event", phase: "handler" });
  const b = diagnostics.observe(new Promise<void>(resolve => { second = resolve; }), { plugin: "two", event: "event", phase: "catch" });
  a.abandon("timeout"); b.abandon("cancelled"); b.abandon("unloaded");
  assert.equal(diagnostics.snapshot().hooks.length, 1); assert.equal(diagnostics.snapshot().omitted, 1);
  second(); await settle(); assert.equal(diagnostics.snapshot().omitted, 0);
  first(); await settle(); assert.deepEqual(diagnostics.snapshot(), { hooks: [], omitted: 0 });
});

test("successful hooks and cooperative cancellation leave no unfinished entries", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController();
  registry.register("event", (input, next) => next(input), { plugin: "done", signal: lifetime.signal });
  assert.equal(await registry.dispatch("event", {}, async () => "done", { signal: lifetime.signal }), "done");
  assert.deepEqual(registry.diagnostics(), { hooks: [], omitted: 0 });
  const caller = new AbortController();
  registry.register("cooperative", (_input, next) => new Promise(resolve => {
    next.signal.addEventListener("abort", () => resolve("stopped"), { once: true });
  }), { plugin: "cooperative", signal: lifetime.signal });
  const pending = registry.dispatch("cooperative", {}, async () => "unused", { signal: caller.signal });
  const rejected = assert.rejects(pending); await settle(); caller.abort(); await rejected; await settle();
  assert.deepEqual(registry.diagnostics(), { hooks: [], omitted: 0 }); lifetime.abort();
});
