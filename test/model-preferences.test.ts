import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMPTY_MODEL_PREFERENCES, RECENT_MODEL_LIMIT, loadModelPreferences, saveModelPreferences, withFavoriteToggled, withRecentModel } from "../src/core/model-preferences.js";
import { sectionedModelOptions } from "../src/tui/repl.js";
import type { SelectOption } from "../src/tui/selector.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

test("favorites toggle and recent models stay unique, newest first and bounded", () => {
  const toggled = withFavoriteToggled(EMPTY_MODEL_PREFERENCES, "a/x");
  assert.deepEqual(toggled.favorites, ["a/x"]);
  assert.deepEqual(withFavoriteToggled(toggled, "a/x").favorites, []);
  assert.equal(EMPTY_MODEL_PREFERENCES.favorites.length, 0, "inputs are never mutated");
  let preferences = EMPTY_MODEL_PREFERENCES;
  for (let i = 0; i < RECENT_MODEL_LIMIT + 3; i++) preferences = withRecentModel(preferences, `p/m${i}`);
  preferences = withRecentModel(preferences, `p/m${RECENT_MODEL_LIMIT}`);
  assert.equal(preferences.recent.length, RECENT_MODEL_LIMIT);
  assert.equal(preferences.recent[0], `p/m${RECENT_MODEL_LIMIT}`);
  assert.equal(new Set(preferences.recent).size, RECENT_MODEL_LIMIT);
});

test("preferences persist in the config folder and tolerate a damaged file", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-model-prefs-"));
  const env = { TALOS_CONFIG_DIR: join(root, "nested") };
  assert.deepEqual(loadModelPreferences(env), EMPTY_MODEL_PREFERENCES);
  assert.equal(saveModelPreferences(env, { favorites: ["a/x"], recent: ["b/y", "a/x"] }), true);
  assert.deepEqual(loadModelPreferences(env), { favorites: ["a/x"], recent: ["b/y", "a/x"] });
  writeFileSync(join(root, "nested", "model-preferences.json"), "{ not json");
  assert.deepEqual(loadModelPreferences(env), EMPTY_MODEL_PREFERENCES);
  assert.equal(saveModelPreferences({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }, { favorites: ["z/z"], recent: [] }), false);
});

test("the model list pins favorites then recent, removes them from the full list and keeps Fusion at the head of it", () => {
  const make = (providerId: string, modelId: string): SelectOption<{ providerId: string; modelId: string; fullModel: string }> => ({
    key: `${providerId}/${modelId}`, label: modelId, detail: "", group: providerId, value: { providerId, modelId, fullModel: `${providerId}/${modelId}` } });
  const options = [make("fusion", ""), make("a", "one"), make("a", "two"), make("b", "three")].map(option => option.value.providerId === "fusion"
    ? { ...option, key: "fusion", value: { providerId: "fusion", modelId: "", fullModel: "fusion" } } : option);
  const original = getLanguage();
  setLanguage("en");
  try {
    const result = sectionedModelOptions(options, { favorites: ["b/three", "fusion", "gone/model"], recent: ["b/three", "a/two"] });
    assert.deepEqual(result.map(option => option.label), ["three", "two", "", "one"]);
    assert.deepEqual(result.map(option => option.section), ["Favorites", "Recent", undefined, undefined]);
  } finally { setLanguage(original); }
});
