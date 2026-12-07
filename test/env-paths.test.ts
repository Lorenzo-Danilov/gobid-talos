import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homeDirFromEnv, talosConfigDir } from "../src/core/env-paths.js";

test("env paths: HOME passato esplicitamente viene rispettato", () => {
  const home = mkdtempSync(join(tmpdir(), "talos-env-home-"));
  assert.equal(homeDirFromEnv({ HOME: home } as NodeJS.ProcessEnv), home);
  assert.equal(talosConfigDir({ HOME: home } as NodeJS.ProcessEnv), join(home, ".talos"));
});

test("env paths: USERPROFILE passato esplicitamente viene rispettato", () => {
  const profile = mkdtempSync(join(tmpdir(), "talos-env-profile-"));
  assert.equal(homeDirFromEnv({ USERPROFILE: profile } as NodeJS.ProcessEnv), profile);
  assert.equal(talosConfigDir({ USERPROFILE: profile } as NodeJS.ProcessEnv), join(profile, ".talos"));
});

test("env paths: TALOS_CONFIG_DIR ha precedenza sulla home", () => {
  const home = mkdtempSync(join(tmpdir(), "talos-env-home-"));
  const config = mkdtempSync(join(tmpdir(), "talos-env-config-"));
  assert.equal(
    talosConfigDir({ HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: config } as NodeJS.ProcessEnv),
    config,
  );
});
