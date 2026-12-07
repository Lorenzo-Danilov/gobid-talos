import { test } from "node:test";
import assert from "node:assert/strict";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("shared middleware composes results, preserves origin and honors managed tiers", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(), calls: string[] = [];
  registry.register("fs.read", async (input, next) => { calls.push("a"); assert.equal(next.origin.plugin, "caller"); const result = await next({ ...input, path: "updated" }); assert.ok(next.trace.some(entry => entry.plugin === "engine")); return "a(" + result + ")"; }, { plugin: "a", signal: lifetime.signal });
  registry.register("fs.read", async (input, next) => { calls.push("b"); assert.ok(Object.isFrozen(input)); return "b(" + await next(input) + ")"; }, { plugin: "b", signal: lifetime.signal });
  const result = await registry.dispatch("fs.read", { path: "original" }, async value => { calls.push("core"); return value.path; }, { signal: lifetime.signal, origin: { plugin: "caller", tier: "user" } });
  assert.equal(result, "a(b(updated))"); assert.deepEqual(calls, ["a", "b", "core"]);
  const protectedChain = new MiddlewareRegistry();
  protectedChain.register("event", (input, next) => next.to(input, "core"), { plugin: "user", signal: lifetime.signal });
  protectedChain.register("event", (_input, _next) => "policy", { plugin: "policy", tier: "append", signal: lifetime.signal });
  await assert.rejects(protectedChain.dispatch("event", {}, async () => "core", { signal: lifetime.signal }), /autorità/);
  lifetime.abort();
});

test("middleware budget excludes downstream waits and recursive API calls skip only active registrations", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController();
  let first = 0, second = 0;
  registry.register("fs.read", async (input, next) => {
    first++;
    if (input.path === "outer") {
      const nested = await registry.dispatch("fs.read", { path: "nested" }, async value => value.path, { signal: next.signal, budgetMs: 30 });
      assert.equal(nested, "b:nested");
    }
    return next(input);
  }, { plugin: "a", signal: lifetime.signal });
  registry.register("fs.read", async (input, next) => { second++; return "b:" + await next(input); }, { plugin: "b", signal: lifetime.signal });
  const result = await registry.dispatch("fs.read", { path: "outer" }, async () => { await wait(90); return "done"; }, { signal: lifetime.signal, budgetMs: 30 });
  assert.equal(result, "b:done"); assert.equal(first, 1); assert.equal(second, 2); lifetime.abort();
});

test("unload cancels pending middleware and removes registrations without affecting other plugins", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController();
  let entered!: () => void; const ready = new Promise<void>(resolve => { entered = resolve; });
  const remove = registry.register("event", async () => { entered(); return new Promise(() => {}); }, { plugin: "gone", signal: lifetime.signal });
  const pending = registry.dispatch("event", {}, async () => "core", { signal: lifetime.signal });
  await ready; remove(); await assert.rejects(pending);
  assert.equal(await registry.dispatch("event", {}, async () => "core", { signal: lifetime.signal }), "core");
  lifetime.abort();
});
