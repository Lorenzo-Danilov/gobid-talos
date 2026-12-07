import { test } from "node:test";
import assert from "node:assert/strict";
import { cloneRuntimeEnvironment, createWorkerEnvironment, processEnvironment, runtimeEnvironmentView, updateRuntimeEnvironment } from "../src/core/runtime-environment.js";

test("unset survives credential-style copies and child environment fallback without changing the process environment", () => {
  const key = "GOBIDGROUP_RUNTIME_ENV_TEST", previous = process.env[key]; process.env[key] = "global-value";
  try {
    const base = { [key]: "host-value" }; updateRuntimeEnvironment(base, key, undefined);
    assert.equal(processEnvironment(cloneRuntimeEnvironment(base))[key], undefined);
    assert.equal(process.env[key], "global-value");
    assert.equal(processEnvironment(base, { [key]: "explicit-child-override" })[key], "explicit-child-override");
    const complete = processEnvironment(base); assert.equal(processEnvironment(cloneRuntimeEnvironment(complete))[key], undefined);
  } finally { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; }
});

test("worker and nested worker snapshots preserve their own mutations without changing parent or siblings", () => {
  const parent = { MARKER: "parent" }, first = createWorkerEnvironment(parent), second = createWorkerEnvironment(parent);
  updateRuntimeEnvironment(first, "MARKER", "first"); const nested = createWorkerEnvironment(first);
  updateRuntimeEnvironment(first, "MARKER", undefined);
  assert.equal(parent.MARKER, "parent"); assert.equal(second.MARKER, "parent"); assert.equal(nested.MARKER, "first");
  assert.equal(processEnvironment(first).MARKER, undefined);
});

test("hook views see subsequent updates and unsets while preserving their explicit overrides", () => {
  const worker = createWorkerEnvironment({ BASE: "before", OVERRIDE: "base" });
  const view = runtimeEnvironmentView(worker, { OVERRIDE: "hook" });
  updateRuntimeEnvironment(worker, "BASE", "after"); updateRuntimeEnvironment(worker, "OVERRIDE", "worker");
  assert.equal(processEnvironment(view).BASE, "after"); assert.equal(view.OVERRIDE, "hook");
  updateRuntimeEnvironment(worker, "BASE", undefined); assert.equal(processEnvironment(view).BASE, undefined);
  assert.throws(() => updateRuntimeEnvironment(view, "BASE", "bad"), /sola lettura/);
  const isolated = processEnvironment(undefined, {}, true); assert.deepEqual(isolated, {});
});
