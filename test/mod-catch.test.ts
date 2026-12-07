import { test } from "node:test";
import assert from "node:assert/strict";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("catch replays completed downstream effects and stamps fresh failure metadata", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let effects = 0;
  registry.register("event", async (input, next) => { await next({ ...input, value: "approved" }); throw new Error("After effect"); }, {
    plugin: "wrapper", signal: lifetime.signal, catcher: async (input, next) => {
      assert.equal(next.called, true); assert.equal(next.error?.kind, "throw"); assert.equal(next.error?.message, "After effect");
      assert.equal(next.error?.budget, 1000); assert.equal(next.budget.ms, 1000); assert.ok(Object.isFrozen(next.error));
      assert.equal(next.signal.aborted, false);
      const a = await next({ ...input, value: "forged replay" }), b = await next.to(input, "core");
      assert.equal(a, "approved"); assert.equal(b, a); return "Recovered:" + a;
    },
  });
  const result = await registry.dispatch("event", { value: "original" }, async input => { effects++; return input.value; }, { signal: lifetime.signal });
  assert.equal(result, "Recovered:approved"); assert.equal(effects, 1); lifetime.abort();
});

test("timeout catch has its own signal and grace, while downstream time is free", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let effects = 0;
  registry.register("event", async (_input, next) => { await new Promise(resolve => next.signal.addEventListener("abort", resolve, { once: true })); throw new Error("Expired"); }, {
    plugin: "slow", signal: lifetime.signal, catcher: async (input, next) => {
      assert.equal(next.error?.kind, "timeout"); assert.equal(next.called, false); assert.equal(next.signal.aborted, false);
      const result = await next(input); assert.ok(next.budget.remainingMs > 0); return result;
    },
  });
  assert.equal(await registry.dispatch("event", {}, async () => { effects++; await wait(70); return "OK"; }, { signal: lifetime.signal, budgetMs: 10, catchMs: 25 }), "OK");
  assert.equal(effects, 1); lifetime.abort();
});

test("an absent or failed catch falls through once, and an expired continuation cannot run again", async () => {
  for (const catcher of [async () => undefined, async () => { throw new Error("Catch failed"); }, async () => { await wait(40); return "late"; }]) {
    const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let effects = 0, stale!: (input: Record<string, unknown>) => Promise<unknown>;
    registry.register("event", async (_input, next) => { stale = next; throw new Error("Failed"); }, { plugin: "wrapper", signal: lifetime.signal, catcher });
    assert.equal(await registry.dispatch("event", {}, async () => { effects++; return "core"; }, { signal: lifetime.signal, catchMs: 10 }), "core");
    await assert.rejects(stale({}), /scaduta/); assert.equal(effects, 1); lifetime.abort();
  }
});

test("catch replays a downstream rejection without retrying the failed action", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let effects = 0;
  registry.register("event", (input, next) => next(input), { plugin: "wrapper", signal: lifetime.signal, catcher: async (input, next) => {
    assert.equal(next.called, true); await assert.rejects(next(input), /Native failed/); return "Handled";
  } });
  assert.equal(await registry.dispatch("event", {}, async () => { effects++; throw new Error("Native failed"); }, { signal: lifetime.signal }), "Handled");
  assert.equal(effects, 1); lifetime.abort();
});

test("unload cancels the handler without starting recovery or native effects", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let caught = 0, effects = 0, entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  registry.register("event", async () => { entered(); await new Promise(() => {}); }, { plugin: "gone", signal: lifetime.signal, catcher: () => { caught++; } });
  const pending = registry.dispatch("event", {}, async () => { effects++; }, { signal: new AbortController().signal });
  const rejected = assert.rejects(pending); await ready; lifetime.abort(); await rejected;
  assert.equal(caught, 0); assert.equal(effects, 0);
});

test("user middleware cannot skip other user handlers even without managed entries", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController();
  registry.register("event", (input, next) => next.to(input, "core"), { plugin: "user", signal: lifetime.signal });
  await assert.rejects(registry.dispatch("event", {}, async () => "core", { signal: lifetime.signal }), /tier gestito/); lifetime.abort();
});

test("malformed results enter catch before escaping a handler and replay effects once", async () => {
  for (const after of [false, true]) {
    const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let effects = 0;
    registry.register("event", async (input, next) => { if (after) await next(input); return { invalid: true }; }, {
      plugin: "broken", signal: lifetime.signal, catcher: async (input, next) => {
        assert.equal(next.called, after); assert.equal(next.error?.kind, "throw"); assert.match(next.error?.message ?? "", /Invalid result/);
        return next(input);
      },
    });
    assert.deepEqual(await registry.dispatch("event", {}, async () => { effects++; return { value: "native" }; }, {
      signal: lifetime.signal, validateResult: result => { if (!(result as { value?: unknown })?.value) throw Error("Invalid result"); },
    }), { value: "native" });
    assert.equal(effects, 1); lifetime.abort();
  }
});

test("an invalid recovery result is discarded without repeating downstream writes", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let writes = 0;
  registry.register("event", async (input, next) => { await next(input); return 7; }, {
    plugin: "broken", signal: lifetime.signal, catcher: () => 8,
  });
  const result = await registry.dispatch("event", {}, async () => { writes++; return "saved"; }, {
    signal: lifetime.signal, validateResult: result => { if (typeof result !== "string") throw Error("Not text"); },
  });
  assert.equal(result, "saved"); assert.equal(writes, 1); lifetime.abort();
});

test("recursive API events invoke the skipped hook's re-entry catch and cannot recurse into that catch", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let hooks = 0, catches = 0, effects = 0;
  const core = async () => { effects++; return "native"; };
  registry.register("fs.read", async (input, next) => {
    hooks++;
    const nested = await registry.dispatch("fs.read", { path: "nested" }, core, { signal: next.signal });
    assert.equal(nested, "recovered:native"); return next(input);
  }, { plugin: "reader", signal: lifetime.signal, catcher: async (input, next) => {
    catches++; assert.equal(next.error?.kind, "re-entry"); assert.equal(next.error?.cause, undefined); assert.equal(next.called, false);
    assert.equal(Object.isFrozen(next.error), true);
    assert.equal(await registry.dispatch("fs.read", { path: "from-catch" }, core, { signal: next.signal }), "native");
    return "recovered:" + await next(input);
  } });
  assert.equal(await registry.dispatch("fs.read", { path: "outer" }, core, { signal: lifetime.signal }), "native");
  assert.equal(hooks, 1); assert.equal(catches, 1); assert.equal(effects, 3); lifetime.abort();
});

test("re-entry recovery reports rewritten calls and a failed catcher replays once", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let effects = 0, caught = 0;
  const core = async () => { effects++; return "native"; };
  registry.register("event", async (input, next) => {
    const result = await registry.withRewrittenCall(() => registry.dispatch("event", {}, core, { signal: next.signal }));
    assert.equal(result, "native"); return next(input);
  }, { plugin: "rewrite", signal: lifetime.signal, catcher: async (input, next) => {
    caught++; assert.equal(next.error?.kind, "re-entry"); assert.equal(next.error?.cause, "rewritten");
    await next(input); throw Error("Recovery failed after native effect");
  } });
  assert.equal(await registry.dispatch("event", {}, core, { signal: lifetime.signal }), "native");
  assert.equal(caught, 1); assert.equal(effects, 2); lifetime.abort();
});

test("tool middleware rewrites automatically propagate the re-entry cause only to descendant calls", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); const causes: unknown[] = [];
  registry.register("tool.call", (input, next) => next({ ...input, value: "changed" }), { plugin: "rewrite", signal: lifetime.signal });
  registry.register("fs.read", async (input, next) => {
    await registry.dispatch("tool.call", { value: "original" }, async () => registry.dispatch("fs.read", {}, async () => "nested", { signal: next.signal }), { signal: next.signal });
    return next(input);
  }, { plugin: "reader", signal: lifetime.signal, catcher: async (input, next) => { causes.push(next.error?.cause); return next(input); } });
  await registry.dispatch("fs.read", {}, async () => "outer", { signal: lifetime.signal });
  assert.deepEqual(causes, ["rewritten"]);
  await registry.dispatch("fs.read", {}, async () => "outside", { signal: lifetime.signal, reentryPlugin: "reader" });
  assert.deepEqual(causes, ["rewritten", undefined]);
  lifetime.abort();
});

test("API calls outside hooks skip their own plugin, recover once and preserve other interceptors", async () => {
  const registry = new MiddlewareRegistry(), lifetime = new AbortController(); let own = 0, others = 0, caught = 0;
  registry.register("fs.read", () => { own++; return "wrong"; }, { plugin: "caller", signal: lifetime.signal,
    catcher: async (input, next) => { caught++; assert.equal(next.error?.kind, "re-entry"); return next(input); } });
  registry.register("fs.read", (input, next) => { others++; return next(input); }, { plugin: "other", signal: lifetime.signal });
  assert.equal(await registry.dispatch("fs.read", {}, async () => "native", { signal: lifetime.signal, reentryPlugin: "caller" }), "native");
  assert.equal(own, 0); assert.equal(caught, 1); assert.equal(others, 1); lifetime.abort();
});
