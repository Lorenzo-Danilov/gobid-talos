import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadVibeProfiles, saveVibeProfile, deleteVibeProfile } from "../src/core/vibe-profiles.js";
import { listVibeModes } from "../src/core/vibe-modes.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { buildConfig } from "../src/core/config.js";
import { buildContextFabric } from "../src/gobidgroup/context-fabric.js";
import { runTurn } from "../src/core/agent.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";

const profile = { id: "custom-personale" as const, label: "Il mio stile", summary: "Il mio flusso", instructions: "PERSONAL-RULE-791: risposte compatte e verifica mirata", checks: "PERSONAL-CHECK-791: verifica il risultato richiesto" };
const fixture = () => { const cwd = mkdtempSync(join(tmpdir(), "talos-vibe-personal-")); return { cwd, env: { TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_CTX_LEARN: "0", TALOS_COMPACTION: "0", TALOS_MODELS_DEV: "0" } }; };

test("personal profiles persist, edit and delete without restoring removed presets", () => {
  const { cwd, env } = fixture();
  assert.deepEqual(listVibeModes(env).map(mode => mode.id), ["classic"]);
  saveVibeProfile(env, profile, true);
  assert.throws(() => saveVibeProfile(env, profile, true), /già/);
  assert.deepEqual(listVibeModes(env).map(mode => mode.id), ["classic", profile.id]);
  saveGlobalSettings(env, { vibeMode: profile.id, effort: "medium" });
  assert.equal(buildConfig({ cwd, env }).vibeMode, profile.id);
  saveVibeProfile(env, { ...profile, instructions: "Modified personal instructions" });
  assert.equal(loadVibeProfiles(env)[0]?.instructions, "Modified personal instructions");
  deleteVibeProfile(env, profile.id);
  assert.equal(buildConfig({ cwd, env }).vibeMode, "classic");
  assert.equal(JSON.parse(readFileSync(join(env.TALOS_CONFIG_DIR, "config.json"), "utf8")).effort, "medium");
  assert.deepEqual(listVibeModes(env).map(mode => mode.id), ["classic"]);
  for (const old of ["auto", "debug", "architect", "swarm", "ultracheck"]) assert.equal(buildConfig({ cwd, env: { ...env, TALOS_VIBE_MODE: old } }).vibeMode, "classic");
});

test("personal instructions reach Context Fabric and the provider on the first turn", async () => {
  const { cwd, env } = fixture(); saveVibeProfile(env, profile); saveGlobalSettings(env, { vibeMode: profile.id });
  const config = buildConfig({ cwd, env });
  const fabric = buildContextFabric({ cwd, env, sessionDir: config.sessionDir, frameId: "probe", memoryScopeId: "probe", selection: profile.id, userText: "Prima richiesta" });
  assert.equal(fabric.mode.id, profile.id);
  assert.match(fabric.systemBlock, /PERSONAL-RULE-791/);
  assert.match(fabric.compile.success, /PERSONAL-CHECK-791/);
  let calls = 0;
  const session = Session.create(config.sessionDir, "first-turn");
  await runTurn({ config, env, session, tools: new ToolRegistry(), confirm: async () => true,
    provider: { id: "test", models: [], complete: async request => {
      calls++;
      assert.match(request.system + request.turnContext, /PERSONAL-RULE-791/);
      assert.match(request.system + request.turnContext, /PERSONAL-CHECK-791/);
      return { text: "Fatto", toolCalls: [], stopReason: "end" };
    } } }, "Esegui la prima richiesta", () => {}, new AbortController().signal);
  assert.equal(calls, 1);
});
