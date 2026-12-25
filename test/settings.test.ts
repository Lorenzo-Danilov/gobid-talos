import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveGlobalSettings } from "../src/core/settings.js";
import { buildConfig } from "../src/core/config.js";
import { globalConfigPath } from "../src/core/global-config-file.js";

function withHome(): { env: NodeJS.ProcessEnv; home: string } {
  const home = mkdtempSync(join(tmpdir(), "talos-home-"));
  const env = { HOME: home, USERPROFILE: home } as NodeJS.ProcessEnv;
  return { env, home };
}

test("settings: path globale rispetta TALOS_NO_GLOBAL_CONFIG", () => {
  const { env, home } = withHome();
  assert.equal(globalConfigPath(env), join(home, ".talos", "config.json"));
  assert.equal(globalConfigPath({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }), null);
});

test("settings: salva il modello scelto in ~/.talos/config.json", () => {
  const { env } = withHome();
  const ok = saveGlobalSettings(env, { model: "claude-code/claude-opus-4-8" });
  assert.equal(ok, true);
  const path = globalConfigPath(env)!;
  const saved = JSON.parse(readFileSync(path, "utf8")) as { model?: string };
  assert.equal(saved.model, "claude-code/claude-opus-4-8");
});

test("settings: merge preserva le altre chiavi e fonde ui.*", () => {
  const { env } = withHome();
  const path = globalConfigPath(env)!;
  saveGlobalSettings(env, { model: "anthropic/claude-sonnet-4-6" });
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...raw, maxTokens: 4096, ui: { banner: "minimal" } }), "utf8");

  saveGlobalSettings(env, { ui: { theme: "gobidgroup-dark" } });

  const saved = JSON.parse(readFileSync(path, "utf8")) as { model?: string; maxTokens?: number; ui?: Record<string, unknown> };
  assert.equal(saved.model, "anthropic/claude-sonnet-4-6");
  assert.equal(saved.maxTokens, 4096);
  assert.equal(saved.ui?.banner, "minimal");
  assert.equal(saved.ui?.theme, "gobidgroup-dark");
});

test("settings: salva la modalita' permessi e buildConfig la rilegge", () => {
  const { env, home } = withHome();
  const cwd = mkdtempSync(join(tmpdir(), "talos-cwd-"));
  const fullEnv = { ...env, TALOS_SESSION_DIR: join(home, "s") } as NodeJS.ProcessEnv;

  assert.equal(buildConfig({ cwd, env: fullEnv }).permMode, "normal");

  assert.equal(saveGlobalSettings(env, { permMode: "auto" }), true);
  assert.equal(buildConfig({ cwd, env: fullEnv }).permMode, "auto");

  const path = globalConfigPath(env)!;
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...raw, permMode: "garbage" }), "utf8");
  assert.equal(buildConfig({ cwd, env: fullEnv }).permMode, "normal");

  assert.equal(buildConfig({ cwd, env: { ...fullEnv, TALOS_PERM_MODE: "acceptEdits" } }).permMode, "acceptEdits");
});

test("settings: disattivato non scrive nulla", () => {
  const { env } = withHome();
  assert.equal(saveGlobalSettings({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }, { model: "x/y" }), false);
});
