import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { detectInstallMethod, effectivePolicy, policyFromConfig, saveUpdatePolicy, updatePolicy, updatePolicyState } from "../src/core/update-policy.js";
import { ConfigurationRegistry } from "../src/extensions/configuration.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { registerCoreConfiguration } from "../src/core/configuration-rows.js";
import type { PiConfig } from "../src/core/config.js";

function workspace(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "talos update policy "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "home"), project = join(base, "project");
  mkdirSync(join(home, ".talos"), { recursive: true });
  mkdirSync(join(project, ".talos"), { recursive: true });
  const userFile = join(home, ".talos", "config.json"), projectFile = join(project, ".talos", "config.json");
  return { base, project, userFile, projectFile,
    env: { HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos") } as NodeJS.ProcessEnv,
    user: (value: object) => writeFileSync(userFile, JSON.stringify(value)),
    local: (value: object) => writeFileSync(projectFile, JSON.stringify(value)) };
}

test("notify is the default and the user config chooses disable, notify or auto", t => {
  const w = workspace(t);
  assert.deepEqual(updatePolicyState(w.env, [w.project]), { policy: "notify", source: "default" });
  for (const policy of ["disable", "notify", "auto"] as const) {
    w.user({ update: policy });
    assert.deepEqual(updatePolicyState(w.env, [w.project]), { policy, source: "user" });
  }
  w.user({ update: "sometimes" });
  assert.equal(updatePolicy(w.env, [w.project]), "notify");
});

test("legacy keys map onto the policy", () => {
  assert.equal(policyFromConfig({ autoupdate: false }), "disable");
  assert.equal(policyFromConfig({ autoupdate: true }), "auto");
  assert.equal(policyFromConfig({ autoupdate: "notify" }), "notify");
  assert.equal(policyFromConfig({ ignoreUpdates: true }), "disable");
  assert.equal(policyFromConfig({ ignoreUpdates: false }), undefined);
  assert.equal(policyFromConfig({ update: "auto", ignoreUpdates: true }), "auto");
});

test("a project can only turn updates off, and environment variables always disable", t => {
  const w = workspace(t);
  w.user({ update: "notify" });
  w.local({ update: "auto" });
  assert.deepEqual(updatePolicyState(w.env, [w.project]), { policy: "notify", source: "user" });
  w.local({ ignoreUpdates: true });
  assert.deepEqual(updatePolicyState(w.env, [w.project]), { policy: "disable", source: "project" });
  assert.equal(updatePolicy(w.env, [join(w.base, "elsewhere")]), "notify");
  for (const name of ["TALOS_DISABLE_AUTOUPDATE", "TALOS_IGNORE_UPDATES", "TALOS_NO_UPDATE_CHECK"]) {
    assert.deepEqual(updatePolicyState({ ...w.env, [name]: "true" }, []), { policy: "disable", source: "environment" });
  }
  assert.equal(updatePolicy({ ...w.env, TALOS_DISABLE_AUTOUPDATE: "0" }, []), "notify");
});

test("saving writes update to the user config and drops legacy keys", t => {
  const w = workspace(t);
  w.user({ model: "x", ignoreUpdates: true, autoupdate: false });
  assert.equal(saveUpdatePolicy(w.env, "auto"), w.userFile);
  assert.deepEqual(JSON.parse(readFileSync(w.userFile, "utf8")), { model: "x", update: "auto" });
  assert.throws(() => saveUpdatePolicy({ ...w.env, TALOS_NO_GLOBAL_CONFIG: "1" }, "notify"));
  assert.throws(() => saveUpdatePolicy(w.env, "later" as never));
});

test("install methods are detected and auto never rewrites a git checkout", t => {
  const w = workspace(t);
  const git = join(w.base, "checkout"), pkg = join(w.base, "lib", "node_modules", "@gobidgroup", "talos"), zip = join(w.base, "zip");
  mkdirSync(join(git, ".git"), { recursive: true }); mkdirSync(pkg, { recursive: true }); mkdirSync(zip);
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@gobidgroup/talos" }));
  writeFileSync(join(zip, "package.json"), JSON.stringify({ name: "@gobidgroup/talos" }));
  assert.equal(detectInstallMethod(git, false), "git");
  assert.equal(detectInstallMethod(pkg, false), "package");
  assert.equal(detectInstallMethod(zip, false), "unknown");
  assert.equal(detectInstallMethod(pkg, true), "native");
  assert.equal(effectivePolicy("auto", "package"), "auto");
  assert.equal(effectivePolicy("auto", "git"), "notify");
  assert.equal(effectivePolicy("auto", "unknown"), "notify");
  assert.equal(effectivePolicy("notify", "native"), "disable");
  assert.equal(effectivePolicy("disable", "package"), "disable");
});

test("the /config row offers the three policies and locks when the project or environment decides", async t => {
  const w = workspace(t);
  const config = { cwd: w.project, model: "anthropic/claude-sonnet-4-6", contextWindow: 0, vibeMode: "classic", effort: "",
    compaction: { enabled: true }, ui: {} } as unknown as PiConfig;
  const options = { signal: new AbortController().signal, origin: { kind: "composer" }, confirm: async () => true };
  const registryFor = (env: NodeJS.ProcessEnv) => {
    const registry = new ConfigurationRegistry(new MiddlewareRegistry());
    registerCoreConfiguration(registry, { get: () => config, set: () => {}, model: () => {}, providers: () => ({}) as never, env });
    return registry;
  };
  const row = async (registry: ConfigurationRegistry) => (await registry.list(options.signal)).find(item => item.key === "updates");
  const registry = registryFor(w.env);
  assert.deepEqual((await row(registry))?.options, ["disable", "notify", "auto"]);
  assert.equal((await row(registry))?.value, "notify");
  assert.equal((await row(registry))?.isLocked, false);
  await registry.set({ key: "updates", value: "auto" }, options);
  assert.equal(updatePolicy(w.env, [w.project]), "auto");
  await assert.rejects(registry.set({ key: "updates", value: "later" }, options));
  assert.equal((await row(registryFor({ ...w.env, TALOS_DISABLE_AUTOUPDATE: "1" })))?.isLocked, true);
  w.local({ ignoreUpdates: true });
  assert.equal((await row(registry))?.value, "disable");
  assert.equal((await row(registry))?.isLocked, true);
});
