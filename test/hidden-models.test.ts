import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hiddenModelRules, modelVisibility } from "../src/core/hidden-models.js";
import { saveGlobalSettings, type PersistableSettings } from "../src/core/settings.js";
import { createModelControl, type RpcModelHost } from "../src/rpc/model-control.js";
import { runModelSetting } from "../src/tui/model-settings-command.js";

function setup(t: { after(run: () => void): void }, hiddenModels: readonly string[] = []) {
  const root = mkdtempSync(join(tmpdir(), "hidden-models-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { TALOS_CONFIG_DIR: root };
  saveGlobalSettings(env, { hiddenModels });
  return env;
}

test("a rule hides a whole service, one model or a family", t => {
  const visible = modelVisibility(setup(t, ["groq", "openai/o3", "openrouter/*free*"]), ["openai/o3"]);
  const models = ["groq/a/b", "groqx/a", "openai/o3", "openai/o3-mini", "openrouter/x/y:free", "openrouter/x/y"];
  assert.deepEqual(models.filter(visible), ["groqx/a", "openai/o3", "openai/o3-mini", "openrouter/x/y"]);
  assert.equal(modelVisibility(undefined)("groq/a"), true);
});

test("a hidden model leaves the list of editors but can still be chosen", async t => {
  const env = setup(t, ["b"]);
  const host = { env, config: { model: "a/uno", effort: "" }, setModel: (model: string) => { host.config = { ...host.config, model }; },
    providers: { list: () => [{ id: "a", models: ["uno", "due"] }, { id: "b", models: ["tre"] }],
      resolve: (model: string) => ({ provider: { id: model.split("/")[0]! }, modelId: model.split("/")[1]! }) } } as unknown as RpcModelHost & { config: { model: string; effort: "" } };
  const control = createModelControl(host, () => []);
  assert.deepEqual((await control.describe()).models, ["a/due", "a/uno"]);
  assert.deepEqual(control.apply({ model: "b/tre" }).models, ["a/due", "a/uno", "b/tre"]);
});

test("/model hide and show edit the saved list", async t => {
  const env = setup(t), notes: [string, boolean | undefined][] = [];
  const host = { env, providers: () => [{ id: "groq", label: "Groq" }], notify: (message: string, error?: boolean) => { notes.push([message, error]); },
    save: (patch: PersistableSettings) => saveGlobalSettings(env, patch), fullName: (model: string) => model === "o3" ? "openai/o3" : undefined };
  await runModelSetting("hide groq", host); await runModelSetting("hide o3", host); await runModelSetting("hide o3", host);
  assert.deepEqual(hiddenModelRules(env), ["groq", "openai/o3"]);
  await runModelSetting("hide boh", host); assert.equal(notes.at(-1)![1], true);
  await runModelSetting("hidden", host); assert.match(notes.at(-1)![0], /groq, openai\/o3/);
  await runModelSetting("show o3", host); assert.deepEqual(hiddenModelRules(env), ["groq"]);
  await runModelSetting("show boh", host); assert.equal(notes.at(-1)![1], true);
  await runModelSetting("show", { ...host, pick: async (_title, _current, rows, withModels) => { assert.equal(withModels, false); return rows[0]!.value; } });
  assert.deepEqual(hiddenModelRules(env), []);
  await runModelSetting("hide", { ...host, pick: async (_title, _current, rows, withModels) => { assert.equal(withModels, true); return rows[0]!.value; } });
  assert.deepEqual(hiddenModelRules(env), ["groq"]);
});
