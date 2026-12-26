import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nameSession } from "../src/core/session-naming.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { titleModelName } from "../src/core/title-model.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { runModelSetting } from "../src/tui/model-settings-command.js";
import type { CompletionRequest, Provider } from "../src/core/types.js";

function setup(t: { after(run: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "title-model-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { TALOS_CONFIG_DIR: root }, seen: { id: string; model: string; effort?: string }[] = [];
  const provider = (id: string): Provider => ({ id, models: [], complete: async (req: CompletionRequest) => { seen.push({ id, model: req.model, effort: req.effort }); return { text: "Titolo", toolCalls: [], stopReason: "end" }; } });
  const config = { ...buildConfig({ cwd: root, env: { TALOS_NO_GLOBAL_CONFIG: "1" } }), sessionDir: root, model: "grande", effort: "high" as const };
  const deps = { config, session: Session.create(root, "titolo"), provider: provider("main"), env, tools: new ToolRegistry(), confirm: async () => false,
    resolveSkillModel: (model: string) => model === "altro/piccolo" ? { provider: provider("altro"), modelId: "piccolo" } : undefined };
  return { root, env, seen, name: () => nameSession(deps, "Una richiesta", () => {}, new AbortController().signal, true) };
}

test("the chosen model writes the title without the effort of the chat model", async t => {
  const { env, seen, name } = setup(t);
  await name(); saveGlobalSettings(env, { titleModel: "altro/piccolo" }); await name();
  saveGlobalSettings(env, { titleModel: "sparito/modello" }); await name();
  assert.deepEqual(seen, [{ id: "main", model: "grande", effort: "high" }, { id: "altro", model: "piccolo", effort: undefined }, { id: "main", model: "grande", effort: "high" }]);
});

test("the variable wins and the project folder has no say", t => {
  const { root, env } = setup(t);
  writeFileSync(join(root, "config.json"), JSON.stringify({ titleModel: "a/b" }));
  assert.equal(titleModelName(env), "a/b"); assert.equal(titleModelName({ ...env, TALOS_TITLE_MODEL: "off" }), undefined);
  assert.equal(titleModelName({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }), undefined);
});

test("/model title saves, removes and refuses unknown models", async t => {
  const { root, env } = setup(t), notes: [string, boolean | undefined][] = [];
  const host = { env, providers: () => [], notify: (message: string, error?: boolean) => { notes.push([message, error]); }, save: (patch: { titleModel?: string }) => saveGlobalSettings(env, patch),
    fullName: (model: string) => model === "piccolo" ? "altro/piccolo" : undefined };
  const saved = () => JSON.parse(readFileSync(join(root, "config.json"), "utf8")).titleModel;
  assert.equal(await runModelSetting("gpt-5", host), false);
  assert.equal(await runModelSetting("title piccolo", host), true); assert.equal(saved(), "altro/piccolo");
  await runModelSetting("title boh", host); assert.equal(notes.at(-1)![1], true); assert.equal(saved(), "altro/piccolo");
  await runModelSetting("title", { ...host, pick: async (_title, current) => { assert.equal(current, "altro/piccolo"); return "off"; } }); assert.equal(saved(), undefined);
  await runModelSetting("title piccolo", { ...host, env: { ...env, TALOS_TITLE_MODEL: "x" } }); assert.equal(saved(), undefined);
});
