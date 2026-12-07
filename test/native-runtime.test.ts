import { test } from "node:test";
import assert from "node:assert/strict";
import { installNativeRuntime, helperRuntimeEnv, nativeRuntime } from "../src/distribution/native-runtime.js";
import { processEnvironment, updateRuntimeEnvironment } from "../src/core/runtime-environment.js";
import { shouldCheckForUpdate } from "../src/core/update-check.js";
import { installTalosUpdate } from "../src/core/self-update.js";

test("native runtime preserves unset variables for helpers and refuses the npm/source updater", async () => {
  assert.equal(nativeRuntime(), undefined);
  const plain = { FIXTURE: "value" }; assert.equal(helperRuntimeEnv(plain), plain);
  installNativeRuntime({ version: "0.1.14", resources: { fixture: "embedded" }, computerUse: {} });
  const environment = { ...process.env, NATIVE_REMOVED_FIXTURE: "private" };
  updateRuntimeEnvironment(environment, "NATIVE_REMOVED_FIXTURE", undefined);
  const helper = helperRuntimeEnv(environment);
  assert.equal(helper.BUN_BE_BUN, "1"); assert.equal(environment.BUN_BE_BUN, undefined);
  assert.equal(processEnvironment(helper).NATIVE_REMOVED_FIXTURE, undefined);
  assert.ok(Object.isFrozen(nativeRuntime())); assert.ok(Object.isFrozen(nativeRuntime()!.resources));
  assert.equal(shouldCheckForUpdate({ mode: "tui", help: false, version: false }, {}, true, true), false);
  assert.deepEqual(await installTalosUpdate({ currentVersion: "0.1.14", version: "0.1.15", tag: "v0.1.15" }, { env: {}, run: async () => { throw new Error("Must not invoke git/npm"); } }), { ok: false, reason: "unsupported", changed: false });
});
