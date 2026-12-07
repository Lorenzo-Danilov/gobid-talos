import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const source = resolve(process.argv[2] ?? ""), root = mkdtempSync(join(tmpdir(), "talos-native-smoke-"));
try {
  const binary = join(root, basename(source)); copyFileSync(source, binary); chmodSync(binary, 0o700);
  const project = join(root, "project"); mkdirSync(project);
  const env = { ...process.env, HOME: root, USERPROFILE: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_NO_UPDATE_CHECK: "1", TALOS_NO_LOGIN: "1", TALOS_NO_ONBOARDING: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0" };
  delete env.BUN_BE_BUN; delete env.BUN_OPTIONS; delete env.NODE_OPTIONS;
  const run = (args, extra = {}) => {
    const result = spawnSync(binary, args, { cwd: project, env: { ...env, ...extra }, encoding: "utf8", timeout: 20000 });
    if (result.error) throw result.error;
    return result;
  };
  const version = run(["--version"], { PATH: root, Path: root }); assert.equal(version.status, 0, version.stderr); assert.match(version.stdout, /\d+\.\d+\.\d+/); assert.doesNotMatch(version.stdout, /dev/);
  const help = run(["--help"]); assert.equal(help.status, 0, help.stderr); assert.match(help.stdout, /--print/);
  const doctor = run(["--doctor", "--json"]); assert.ok([0, 1].includes(doctor.status), doctor.stderr); assert.ok(Array.isArray(JSON.parse(doctor.stdout).checks));
  const helper = join(root, "helper.cjs"); writeFileSync(helper, "console.log('EMBEDDED_RUNTIME_OK')");
  const runtime = run(["run", helper], { BUN_BE_BUN: "1", PATH: root, Path: root }); assert.equal(runtime.status, 0, runtime.stderr); assert.match(runtime.stdout, /EMBEDDED_RUNTIME_OK/);
  const bad = run(["--invalid-native-smoke-option"]); assert.notEqual(bad.status, 0);
  console.log("PASS: native executable relocated outside checkout, version, help, doctor, embedded helper runtime and argument validation");
} finally { rmSync(root, { recursive: true, force: true }); }
