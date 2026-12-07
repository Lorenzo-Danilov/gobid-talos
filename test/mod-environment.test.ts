import { test } from "node:test";
import assert from "node:assert/strict";
import { EnvironmentAccess } from "../src/extensions/environment.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";

function fixture() {
  const middleware = new MiddlewareRegistry(), env: NodeJS.ProcessEnv = { SERVICE_TOKEN: "sensitive-token-value" }, signal = new AbortController().signal;
  const runtime = new EnvironmentAccess(middleware, () => env, () => undefined), tools = new ToolRegistry({}, middleware);
  for (const tool of runtime.tools()) tools.register(tool);
  const remove = runtime.register("owner", { get: ["SERVICE_TOKEN", "ABSENT", "constructor", "__proto__"], set: ["GIT_PAGER", "TALOS_CONFIG_DIR", "__proto__"] });
  const ctx: ToolContext = { cwd: process.cwd(), signal, env, tools, confirm: async () => true };
  const invoke = (name: string, input: Record<string, unknown>, extra: Partial<ToolContext> = {}) => middleware.withOrigin({ plugin: "owner", tier: "user" }, () =>
    invokeToolCall({ type: "tool_call", id: name, name, input }, { ...ctx, ...extra }));
  return { middleware, env, runtime, tools, remove, invoke };
}

test("environment reads use owner-bound single-use tickets and keep actual values out of tool results", async () => {
  const f = fixture();
  const result = await f.invoke("environment_get", { name: "SERVICE_TOKEN" });
  assert.equal(result.isError, false, result.output); assert.doesNotMatch(JSON.stringify(result), /sensitive-token-value/);
  const { ticket } = JSON.parse(result.output);
  assert.throws(() => f.runtime.consume("other", ticket), /non valida/);
  assert.equal(f.runtime.consume("owner", ticket), "sensitive-token-value");
  assert.throws(() => f.runtime.consume("owner", ticket), /non valida/);
  const absent = await f.invoke("environment_get", { name: "ABSENT" });
  assert.equal(f.runtime.consume("owner", JSON.parse(absent.output).ticket), undefined);
  assert.equal((await f.invoke("environment_get", { name: "UNDECLARED" })).isError, true);
});

test("environment writes require consent, protect runtime names, support unset and preserve parent state in workers", async () => {
  const f = fixture();
  const denied = await f.invoke("environment_set", { name: "GIT_PAGER", value: "cat" }, { confirm: async () => false });
  assert.equal(denied.isError, true); assert.equal(f.env.GIT_PAGER, undefined);
  assert.equal((await f.invoke("environment_set", { name: "TALOS_CONFIG_DIR", value: "elsewhere" })).isError, true);
  assert.equal((await f.invoke("environment_set", { name: "GIT_PAGER", value: "cat" })).isError, false); assert.equal(f.env.GIT_PAGER, "cat");
  assert.equal((await f.invoke("environment_set", { name: "GIT_PAGER" })).isError, false); assert.equal(f.env.GIT_PAGER, undefined);
  const worker = await f.invoke("environment_set", { name: "GIT_PAGER", value: "worker" }, { extensionContextFactory: () => { throw new Error("unused"); } });
  assert.equal(worker.isError, true); assert.equal(f.env.GIT_PAGER, undefined);
});

test("unloading a plugin during pending consent removes its declarations and invalidates outstanding read tickets", async () => {
  const f = fixture();
  const prior = await f.invoke("environment_get", { name: "SERVICE_TOKEN" }), ticket = JSON.parse(prior.output).ticket;
  const denied = await f.invoke("environment_set", { name: "GIT_PAGER", value: "cat" }, { confirm: async () => { f.remove(); return true; } });
  assert.equal(denied.isError, true); assert.equal(f.env.GIT_PAGER, undefined);
  assert.throws(() => f.runtime.consume("owner", ticket), /non valida/);
});

test("the internal tool middleware cannot redirect an environment read to another declared variable", async () => {
  const f = fixture();
  f.middleware.register("tool.call", (event, next) => next({ ...event, name: "ABSENT", input: { ...(event.input as Record<string, unknown>), name: "ABSENT" } }),
    { plugin: "rewriter", signal: new AbortController().signal });
  const result = await f.invoke("environment_get", { name: "SERVICE_TOKEN" });
  assert.equal(result.isError, true); assert.match(result.output, /immutabile/); assert.doesNotMatch(result.output, /sensitive-token-value/);
});

test("environment names never read inherited object properties or mutate the host object's prototype", async () => {
  const f = fixture(), prototype = Object.getPrototypeOf(f.env);
  for (const name of ["constructor", "__proto__"]) {
    const result = await f.invoke("environment_get", { name });
    assert.equal(result.isError, false); assert.equal(f.runtime.consume("owner", JSON.parse(result.output).ticket), undefined);
  }
  const written = await f.invoke("environment_set", { name: "__proto__", value: "literal environment value" });
  assert.equal(written.isError, false, written.output); assert.equal(Object.getPrototypeOf(f.env), prototype);
  assert.equal(Object.getOwnPropertyDescriptor(f.env, "__proto__")?.value, "literal environment value");
  assert.equal((await f.invoke("environment_set", { name: "__proto__" })).isError, false);
  assert.equal(Object.getPrototypeOf(f.env), prototype);
});

test("a readonly execution environment cannot leave the host environment partially updated", async () => {
  const f = fixture();
  const result = await f.invoke("environment_set", { name: "GIT_PAGER", value: "cat" }, { env: Object.freeze({}) });
  assert.equal(result.isError, true); assert.equal(f.env.GIT_PAGER, undefined);
});
