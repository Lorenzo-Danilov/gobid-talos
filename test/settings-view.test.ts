import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../src/core/config.js";
import { readPlainSettings } from "../src/core/settings-view.js";
import { setSessionPermissionRules } from "../src/core/permission-rules.js";

test("settings sources retain loaded public settings while the merge follows runtime values and excludes credentials", t => {
  const root = mkdtempSync(join(tmpdir(), "settings-view-")), cwd = join(root, "project"), global = join(root, "config");
  t.after(() => rmSync(root, { recursive: true, force: true })); mkdirSync(join(cwd, ".talos"), { recursive: true }); mkdirSync(global);
  writeFileSync(join(global, "config.json"), JSON.stringify({ model: "user/model", ui: { theme: "user-theme" }, providers: { external: { apiKey: "private-provider-key" } }, plugins: { private: { options: { token: "private-plugin-key" } } } }));
  writeFileSync(join(cwd, "talos.config.json"), JSON.stringify({ model: "project/model", compaction: { enabled: false } }));
  writeFileSync(join(cwd, ".talos/config.json"), JSON.stringify({ ui: { theme: "project-theme" } }));
  const env = { HOME: root, TALOS_CONFIG_DIR: global, TALOS_MODEL: "env/model" }, config = buildConfig({ cwd, env });
  const options = { env, trusted: true };
  assert.equal(readPlainSettings(config, { source: "user" }, options).model, "user/model");
  const project = readPlainSettings(config, { source: "project" }, options);
  assert.equal(project.model, "project/model"); assert.deepEqual(project.ui, { theme: "project-theme" });
  assert.equal(readPlainSettings(config, {}, options).model, "env/model");
  assert.equal(readPlainSettings({ ...config, model: "runtime/model" }, {}, options).model, "runtime/model");
  writeFileSync(join(global, "config.json"), '{"model":"disk-changed"}');
  assert.equal(readPlainSettings(config, { source: "user" }, options).model, "user/model");
  const all = JSON.stringify([config.settingsSources, readPlainSettings(config, {}, options)]);
  assert.doesNotMatch(all, /private-provider-key|private-plugin-key|apiKey|providers/);
  (project.ui as Record<string, unknown>).theme = "mutated";
  assert.deepEqual(readPlainSettings(config, { source: "project" }, options).ui, { theme: "project-theme" });
});

test("settings permissions match trust, managed and session layers without leaking unrelated policy fields", t => {
  const root = mkdtempSync(join(tmpdir(), "settings-policy-")), global = join(root, "global");
  t.after(() => rmSync(root, { recursive: true, force: true })); mkdirSync(join(root, ".talos")); mkdirSync(global);
  const policy = join(root, "managed.json");
  writeFileSync(policy, JSON.stringify({ permissions: { deny: ["Bash"] }, apiKey: "not-settings" }));
  writeFileSync(join(root, ".talos/permissions.local.json"), JSON.stringify({ ask: ["Write"] }));
  writeFileSync(join(global, "permissions.json"), JSON.stringify({ allow: ["Read"] }));
  const env = { HOME: root, TALOS_CONFIG_DIR: global, TALOS_MANAGED_PERMISSIONS: policy }, config = buildConfig({ cwd: root, env }), session = {};
  setSessionPermissionRules(session, { allow: [], ask: [], deny: ["Edit"] });
  const options = { env, trusted: true, session };
  assert.deepEqual(readPlainSettings(config, { source: "policy" }, options), { permissions: { allow: [], ask: [], deny: ["Bash"] } });
  assert.deepEqual(readPlainSettings(config, { source: "local" }, options).permissions, { allow: [], ask: ["Write"], deny: [] });
  assert.deepEqual(readPlainSettings(config, {}, options).permissions, { allow: ["Read"], ask: ["Write"], deny: ["Bash", "Edit"] });
  assert.deepEqual(readPlainSettings(config, { source: "local" }, { ...options, trusted: false }).permissions, { allow: [], ask: [], deny: [] });
  assert.throws(() => readPlainSettings(config, { source: "raw-credentials" }, options), /non valida/);
});
