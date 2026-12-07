import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative, isAbsolute } from "node:path";
import { defaultSessionDir, homeDirFromEnv, talosConfigDir } from "../src/core/env-paths.js";

const realHome = process.env["TALOS_TEST_REAL_HOME"];
const realConfig = realHome ? join(realHome, ".talos") : "";

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

test("il preload di isolamento e' attivo", () => {
  assert.ok(realHome, "test/setup/isolamento-config.ts non e' stato caricato (bunfig.toml)");
  assert.notEqual(homedir(), realHome);
  assert.ok(!inside(realHome!, tmpdir()) || !inside(realConfig, tmpdir()));
});

test("nessuna sessionDir dei test finisce nella config dir reale", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-guardia-"));
  for (const env of [process.env, {}, { HOME: "" }, { USERPROFILE: "" }]) {
    assert.ok(!inside(realConfig, talosConfigDir(env)), `talosConfigDir con env ${JSON.stringify(Object.keys(env))}`);
    assert.ok(!inside(realConfig, defaultSessionDir(cwd, env)));
    assert.notEqual(homeDirFromEnv(env), realHome);
  }
});
