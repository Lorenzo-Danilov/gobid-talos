import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { cachePluginVersion } from "../src/plugins/version-cache.js";
import { collectPluginVersions, retainPluginVersions, withPluginCacheLock } from "../src/plugins/version-lifecycle.js";
import { updatePluginScope, clearPluginScope, pluginScopeEnvironment } from "../src/plugins/scopes.js";
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "plugin-cache-")), source = join(root, "source"), cwd = join(root, "project");
  mkdirSync(join(source, ".claude-plugin"), { recursive: true }); mkdirSync(cwd);
  writeFileSync(join(source, ".claude-plugin/plugin.json"), '{"name":"cached","version":"1.0.0"}');
  const env = pluginScopeEnvironment({ ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }, cwd, true);
  return { root, cwd, source, env };
}
test("cache GC retains active leases and project pins, then removes an unused unmodified version", () => {
  const { source, env } = fixture(), version = cachePluginVersion(env, source);
  const release = retainPluginVersions(env, [version.plugin.root]);
  assert.deepEqual(collectPluginVersions(env, true).removed, []); assert.ok(existsSync(version.plugin.root));
  updatePluginScope(env, "cached", "project", { pinnedDigest: version.pinnedDigest, pinnedVersion: version.pinnedVersion }, {});
  release(); assert.deepEqual(collectPluginVersions(env, true).removed, []);
  clearPluginScope(env, "cached", "project");
  assert.equal(collectPluginVersions(env).candidates.length, 1); assert.ok(existsSync(version.plugin.root));
  assert.equal(collectPluginVersions(env, true).removed.length, 1); assert.equal(existsSync(version.plugin.root), false);
});
test("cache GC recovers a terminated process lease but preserves locally modified versions", () => {
  const { source, env } = fixture(), version = cachePluginVersion(env, source);
  const result = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }); assert.equal(result.status, 0);
  writeFileSync(join(env.TALOS_CONFIG_DIR!, "plugin-version-leases.json"), JSON.stringify({ abandoned: { pid: Number(result.stdout.trim()), versions: [] } }));
  writeFileSync(join(version.plugin.root, "local-edit.txt"), "keep this work");
  const report = collectPluginVersions(env, true);
  assert.equal(report.staleLeases, 1); assert.equal(report.modified.length, 1); assert.deepEqual(report.removed, []);
  assert.equal(readFileSync(join(version.plugin.root, "local-edit.txt"), "utf8"), "keep this work");
});
test("GC waits for a concurrent project selection and rechecks the committed pin", async t => {
  const { root, source, env } = fixture(), version = cachePluginVersion(env, source), ready = join(root, "ready"), report = join(root, "report.json");
  const module = new URL("../src/plugins/version-lifecycle.ts", import.meta.url).href;
  let child: ReturnType<typeof spawn>;
  withPluginCacheLock(env, () => {
    child = spawn(process.execPath, ["-e", `import{writeFileSync}from'node:fs';import{collectPluginVersions}from${JSON.stringify(module)};writeFileSync(${JSON.stringify(ready)},'ready');writeFileSync(${JSON.stringify(report)},JSON.stringify(collectPluginVersions(process.env,true)));`], { env, stdio: ["ignore", "ignore", "pipe"] });
    t.after(() => child.kill());
    const deadline = Date.now() + 3000;
    while (!existsSync(ready) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    assert.ok(existsSync(ready), "GC child started");
    updatePluginScope(env, "cached", "project", { pinnedDigest: version.pinnedDigest, pinnedVersion: version.pinnedVersion }, {});
  });
  await new Promise<void>((resolve, reject) => { child!.once("error", reject); child!.once("exit", code => code === 0 ? resolve() : reject(new Error("GC child exit " + code))); });
  assert.deepEqual(JSON.parse(readFileSync(report, "utf8")).removed, []); assert.ok(existsSync(version.plugin.root));
});
