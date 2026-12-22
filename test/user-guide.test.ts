import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../src/core/config.js";
import { DEFAULT_FUSION, fusionDecisionEnv, parseFusion } from "../src/core/fusion.js";
import { resolveJevTransport } from "../src/fusion/jev.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { DIVE_DECISION_KEY_ENV, DEFAULT_USER_GUIDE, parseUserGuide, SPEECH_PRESETS, USER_GUIDE_GUIDANCE, userGuideFromEnv, withUserGuide } from "../src/core/user-guide.js";

test("user-guide parses presets, explicit speech fields and rejects invalid values", () => {
  assert.equal(parseUserGuide(undefined), undefined);
  assert.deepEqual(parseUserGuide(true), { ...DEFAULT_USER_GUIDE, enabled: true });
  assert.equal(parseUserGuide(false)?.enabled, false);
  const groq = parseUserGuide({ speech: "groq-whisper", decisionModel: "typesafe/jev-2" })!;
  assert.equal(groq.enabled, true);
  assert.equal(groq.speech.baseUrl, "https://api.groq.com/openai/v1");
  assert.equal(groq.decisionModel, "typesafe/jev-2");
  const custom = parseUserGuide({ speech: { preset: "local-whisper", baseUrl: "http://10.0.0.2:9000/v1/", language: "it" }, microphone: "arecord -q" })!;
  assert.deepEqual(custom.speech, { provider: "openai-compatible", model: "whisper-1", baseUrl: "http://10.0.0.2:9000/v1", apiKeyEnv: "", language: "it" });
  assert.equal(custom.microphone, "arecord -q");
  assert.throws(() => parseUserGuide({ speech: "nope" }), /preset/);
  assert.throws(() => parseUserGuide({ speech: { provider: "carrier-pigeon" } }), /provider/);
  assert.throws(() => parseUserGuide({ speech: { baseUrl: "ftp://x" } }), /http/);
  assert.throws(() => parseUserGuide({ speech: { apiKeyEnv: "sk-123" } }), /variabile/);
  assert.equal(SPEECH_PRESETS.length >= 4, true);
});

test("user-guide defaults to the current OpenAI transcribers and upgrades saved legacy ones", () => {
  assert.equal(DEFAULT_USER_GUIDE.speech.model, "gpt-live-transcribe");
  assert.deepEqual(SPEECH_PRESETS.map(preset => preset.speech.model).filter(model => /gpt-4o|whisper-1$/.test(model) && !model.startsWith("whisper-1")), []);
  assert.equal(parseUserGuide({ speech: "openai-realtime-mini" })?.speech.model, "gpt-live-transcribe");
  assert.equal(parseUserGuide({ speech: "openai-whisper" })?.speech.model, "gpt-transcribe");
  assert.equal(parseUserGuide({ speech: { provider: "openai-realtime", model: "gpt-4o-transcribe" } })?.speech.model, "gpt-live-transcribe");
  assert.equal(parseUserGuide({ speech: { provider: "openai-compatible", model: "whisper-1", baseUrl: "https://api.openai.com/v1" } })?.speech.model, "gpt-transcribe");
  assert.equal(parseUserGuide({ speech: { preset: "local-whisper" } })?.speech.model, "whisper-1");
});

test("user-guide env overrides the settings field by field", () => {
  assert.equal(userGuideFromEnv({}, undefined), undefined);
  const base = parseUserGuide({ enabled: false, speech: "openai-transcribe" });
  const merged = userGuideFromEnv({ TALOS_USER_GUIDE: "1", TALOS_USER_GUIDE_SPEECH_MODEL: "gpt-transcribe-2", TALOS_USER_GUIDE_DECISION_MODEL: "typesafe/jev-9" }, base)!;
  assert.equal(merged.enabled, true);
  assert.equal(merged.speech.provider, "openai-compatible");
  assert.equal(merged.speech.model, "gpt-transcribe-2");
  assert.equal(merged.decisionModel, "typesafe/jev-9");
  assert.equal(userGuideFromEnv({ TALOS_USER_GUIDE: "0" }, merged)!.enabled, false);
});

test("buildConfig reads the user-guide key and saveGlobalSettings writes it back", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-user-guide-"));
  try {
    writeFileSync(join(cwd, "talos.config.json"), JSON.stringify({ "user-guide": { speech: "groq-whisper" } }));
    const config = buildConfig({ cwd, env: { TALOS_NO_GLOBAL_CONFIG: "1", HOME: cwd } });
    assert.equal(config.userGuide?.enabled, true);
    assert.equal(config.userGuide?.speech.model, "whisper-large-v3-turbo");
    const env = { TALOS_CONFIG_DIR: join(cwd, "cfg") };
    assert.equal(saveGlobalSettings(env, { userGuide: { ...config.userGuide!, decisionModel: "typesafe/jev-2" } }), true);
    const saved = JSON.parse(readFileSync(join(cwd, "cfg", "config.json"), "utf8"));
    assert.equal(saved["user-guide"].decisionModel, "typesafe/jev-2");
    assert.equal(parseUserGuide(saved["user-guide"])?.speech.baseUrl, "https://api.groq.com/openai/v1");
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("withUserGuide turns Fusion on with the decision model and the voice guidance once", () => {
  const off = { fusion: null, turnSystem: "host", userGuide: DEFAULT_USER_GUIDE };
  assert.equal(withUserGuide(off), off);
  const on = withUserGuide({ fusion: null, turnSystem: "host", userGuide: { ...DEFAULT_USER_GUIDE, enabled: true, decisionModel: "typesafe/jev-2" } });
  assert.deepEqual(on.fusion, { ...DEFAULT_FUSION, decisionModel: "typesafe/jev-2", decisionKeyEnv: DIVE_DECISION_KEY_ENV });
  assert.equal(on.turnSystem, `host\n\n${USER_GUIDE_GUIDANCE}`);
  assert.equal(on.userGuide?.enabled, false);
  assert.equal(withUserGuide(on), on);
  const kept = withUserGuide({ fusion: { ...DEFAULT_FUSION, gate: "auto" as const, focus: false }, userGuide: { ...DEFAULT_USER_GUIDE, enabled: true } });
  assert.deepEqual(kept.fusion, { ...DEFAULT_FUSION, gate: "auto", focus: true, decisionKeyEnv: DIVE_DECISION_KEY_ENV });
});

test("decision model off keeps Dive on without Fusion", () => {
  assert.equal(parseUserGuide({ decisionModel: "off" })?.decisionModel, "off");
  const off = withUserGuide({ fusion: undefined, turnSystem: "host", userGuide: { ...DEFAULT_USER_GUIDE, enabled: true, decisionModel: "off" } });
  assert.equal(off.fusion, undefined);
  assert.equal(off.turnSystem, `host\n\n${USER_GUIDE_GUIDANCE}`);
  assert.equal(userGuideFromEnv({ TALOS_USER_GUIDE: "1", TALOS_USER_GUIDE_DECISION_MODEL: "off" }, undefined)?.decisionModel, "off");
  assert.throws(() => userGuideFromEnv({ TALOS_USER_GUIDE_DECISION_MODEL: "luna" }, undefined), /decision model/);
});

test("with Dive on the decision model uses its dedicated key, otherwise the OpenRouter one", () => {
  const dive = withUserGuide({ fusion: null, userGuide: { ...DEFAULT_USER_GUIDE, enabled: true } }).fusion!;
  const env = { OPENROUTER_API_KEY: "shared", [DIVE_DECISION_KEY_ENV]: "decision-only" };
  assert.equal(resolveJevTransport(fusionDecisionEnv(dive, env))?.authorization, "Bearer decision-only");
  assert.equal(resolveJevTransport(fusionDecisionEnv(DEFAULT_FUSION, env))?.authorization, "Bearer shared");
  assert.equal(resolveJevTransport(fusionDecisionEnv(dive, { OPENROUTER_API_KEY: "shared" }))?.authorization, "Bearer shared");
  assert.equal(resolveJevTransport(fusionDecisionEnv(dive, { [DIVE_DECISION_KEY_ENV]: "decision-only", TALOS_CONFIG_DIR: "/nonexistent" }))?.authorization, "Bearer decision-only");
  assert.equal(fusionDecisionEnv(dive, { ...env, TALOS_JEV_API_KEY: "explicit" })["TALOS_JEV_API_KEY"], "explicit");
});

test("Fusion decision model is parsed and becomes the Jev model unless the env sets one", () => {
  assert.equal(parseFusion({ decisionModel: "typesafe/jev-2" })?.decisionModel, "typesafe/jev-2");
  assert.throws(() => parseFusion({ decisionModel: "jev" }), /decision model/);
  const fusion = { ...DEFAULT_FUSION, decisionModel: "typesafe/jev-2" };
  assert.equal(fusionDecisionEnv(fusion, {})["TALOS_JEV_MODEL"], "typesafe/jev-2");
  assert.equal(fusionDecisionEnv(fusion, { TALOS_JEV_MODEL: "typesafe/jev-1" })["TALOS_JEV_MODEL"], "typesafe/jev-1");
  assert.equal(fusionDecisionEnv(DEFAULT_FUSION, {})["TALOS_JEV_MODEL"], undefined);
});
