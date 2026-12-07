import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { finalizeCliInstallation, installationPrefix, windowsCliShim } from "../src/core/cli-installation.js";

test("installation paths are absolute and cannot inject extra PATH entries", () => {
  assert.ok(isAbsolute(installationPrefix("relative install")));
  for (const value of ["bad\npath", process.platform === "win32" ? "C:\\Talos;C:\\evil" : "/talos:/evil"]) {
    assert.throws(() => installationPrefix(value));
  }
  assert.match(windowsCliShim(), /%~dp0\.talos-runtime\\node\.exe/);
  assert.equal(/[^\x00-\x7f]/.test(windowsCliShim()), false);
});

test("Windows launchers preserve other commands and work without changing execution policy", { skip: process.platform !== "win32" }, t => {
  const prefix = mkdtempSync(join(tmpdir(), "talos shim test "));
  t.after(() => rmSync(prefix, { recursive: true, force: true }));
  const root = join(prefix, "node_modules/@gobidgroup/talos");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@gobidgroup/talos", version: "0.2.0" }));
  const npmShim = 'node "$basedir/node_modules/@gobidgroup/talos/dist/index.js"';
  writeFileSync(join(prefix, "talos.cmd"), npmShim);
  writeFileSync(join(prefix, "talos.ps1"), npmShim);
  writeFileSync(join(prefix, "other.cmd"), "another package");
  writeFileSync(join(prefix, "other.ps1"), "another package");
  finalizeCliInstallation(root, "0.2.0");
  assert.equal(existsSync(join(prefix, "talos.ps1")), false);
  assert.equal(readFileSync(join(prefix, "other.ps1"), "utf8"), "another package");
  assert.throws(() => finalizeCliInstallation(root, "0.3.0"));
});
