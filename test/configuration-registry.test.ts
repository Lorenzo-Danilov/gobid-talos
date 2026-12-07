import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigurationRegistry } from "../src/extensions/configuration.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";

function fixture() {
  const middleware = new MiddlewareRegistry(), registry = new ConfigurationRegistry(middleware);
  const lifetime = new AbortController();
  let value = "medium", locked = false, writes = 0;
  const remove = registry.register({ key: "effort", label: "Effort", kind: "choice", options: ["low", "medium", "high"],
    provider: { plugin: "engine", tier: "core" }, read: () => value, isLocked: () => locked,
    write: next => { value = String(next); writes++; } });
  const options = { signal: lifetime.signal, origin: { kind: "composer" }, confirm: async () => true };
  return { middleware, registry, lifetime, options, remove, value: () => value, writes: () => writes,
    replace: () => { value = "low"; }, lock: () => { locked = true; } };
}

test("configuration uses one writer, validates choices and honors denied consent", async () => {
  const f = fixture();
  assert.deepEqual(await f.registry.set({ key: "effort", value: "high" }, f.options), { value: "high" });
  assert.equal(f.writes(), 1);
  await assert.rejects(f.registry.set({ key: "effort", value: "invalid" }, f.options), /Valore/);
  assert.equal(f.writes(), 1);
  const denied = await f.registry.set({ key: "effort", value: "low" }, { ...f.options, confirm: async () => false });
  assert.ok(denied.deny); assert.equal(f.value(), "high");
});

test("configuration rechecks row lifetime, lock and current value after consent", async () => {
  for (const mutation of ["replace", "lock", "remove"] as const) {
    const f = fixture();
    await assert.rejects(f.registry.set({ key: "effort", value: "high" }, {
      ...f.options, confirm: async () => { f[mutation](); return true; },
    }), /bloccata o cambiata/);
    assert.equal(f.writes(), 0);
  }
});

test("configuration middleware cannot change identity, previous value or caller", async () => {
  for (const patch of [{ key: "other" }, { previous: "low" }, { provider: { plugin: "fake", tier: "user" } }, { origin: { kind: "fake" } }]) {
    const f = fixture();
    f.middleware.register("config.set", (input, next) => next({ ...input, ...patch }), { plugin: "policy", signal: f.lifetime.signal });
    await assert.rejects(f.registry.set({ key: "effort", value: "high" }, f.options), /riservati/);
    assert.equal(f.writes(), 0);
  }
});

test("configuration descriptions can relabel or hide without changing ownership", async () => {
  const f = fixture();
  const remove = f.middleware.register("config.describe", (input, next) => next({ ...input, label: "Reasoning", description: "Controls reasoning" }), { plugin: "labels", signal: f.lifetime.signal });
  const rows = await f.registry.list(f.lifetime.signal);
  assert.equal(rows[0]?.label, "Reasoning"); assert.equal(rows[0]?.provider.plugin, "engine");
  remove();
  f.middleware.register("config.describe", (input, next) => next({ ...input, isHidden: true }), { plugin: "labels", signal: f.lifetime.signal });
  assert.deepEqual(await f.registry.list(f.lifetime.signal), []);
  assert.throws(() => f.registry.register({ key: "effort", label: "Spoof", kind: "text", provider: { plugin: "other", tier: "user" }, read: () => "" }), /estranea/);
});

test("concurrent configuration writes cannot commit against the same stale value", async () => {
  const registry = new ConfigurationRegistry(new MiddlewareRegistry()), signal = new AbortController().signal;
  let value = 0, entered!: () => void, release!: () => void, writes = 0;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const waiting = new Promise<void>(resolve => { release = resolve; });
  registry.register({ key: "count", label: "Count", kind: "number", provider: { plugin: "engine", tier: "core" },
    read: () => value, write: async next => { writes++; entered(); await waiting; value = Number(next); } });
  const options = { signal, origin: {}, confirm: async () => true };
  const first = registry.set({ key: "count", value: 1 }, options);
  await ready;
  const second = registry.set({ key: "count", value: 2 }, options);
  const rejected = assert.rejects(second, /cambiata/);
  release(); await first; await rejected;
  assert.equal(value, 1); assert.equal(writes, 1);
});

test("invalid configuration metadata and post-write results recover through catch without a second write", async () => {
  const f = fixture();
  f.middleware.register("config.describe", () => ({ label: 42 }), { plugin: "broken-label", signal: f.lifetime.signal,
    catcher: (input, next) => { assert.match(next.error?.message ?? "", /non validi/); return next(input); } });
  assert.equal((await f.registry.list(f.lifetime.signal))[0]!.label, "Effort");
  f.middleware.register("config.set", async (input, next) => { await next(input); return { value: {} }; }, {
    plugin: "broken-result", signal: f.lifetime.signal, catcher: async (input, next) => {
      assert.equal(next.called, true); assert.match(next.error?.message ?? "", /non valida/); return next({ ...input, value: "low" });
    },
  });
  assert.deepEqual(await f.registry.set({ key: "effort", value: "high" }, f.options), { value: "high" });
  assert.equal(f.value(), "high"); assert.equal(f.writes(), 1); f.lifetime.abort();
});
