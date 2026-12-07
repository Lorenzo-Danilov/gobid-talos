import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { showCustomProviderMenu } from "../src/tui/custom-provider-menu.js";
import { loadCustomProviders } from "../src/core/custom-providers.js";
import { defaultRegistry } from "../src/providers/registry.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { InputControl } from "../src/tui/repl.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

test("custom provider setup masks the key, previews metadata and saves only after confirmation", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  const env = { TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-custom-menu-")) };
  let providers = defaultRegistry(env, { detectOAuth: false }), frame: string[] = [], reloads = 0;
  const harness = { env, get providers() { return providers; }, reloadProviders() { reloads++; providers = defaultRegistry(env, { detectOAuth: false }); } } as unknown as Harness;
  const answers = ["Company endpoint", "https://company.example/v1", "test-hidden-key", "vendor/model-one, model-two"];
  const ctl = { pause() {}, resume() {}, write() { assert.fail("setup must not write to chat"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; },
    promptInput: async (_label: string, options: { panelTitle?: string; secret?: boolean }) => {
      assert.ok(options.panelTitle);
      if (answers[0] === "test-hidden-key") assert.equal(options.secret, true);
      return answers.shift() ?? null;
    } } as unknown as InputControl;
  const options = { harness, ctl, discover: async () => [], theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100 };
  const pending = showCustomProviderMenu(options);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(frame.length, 29);
  assert.match(plainText(frame.join("\n")), /model-one/);
  assert.doesNotMatch(plainText(frame.join("\n")), /test-hidden-key/);
  assert.equal(loadCustomProviders(env).length, 0);
  stdin.emit("data", "\r");
  assert.equal(await pending, true);
  assert.equal(reloads, 1);
  assert.deepEqual(providers.get("custom-company-endpoint")?.models, ["vendor/model-one", "model-two"]);
  answers.push("Corporate gateway", "https://models.company.internal/v1", "test-hidden-key");
  const automatic = showCustomProviderMenu({ ...options, discover: async (endpoint, key) => {
    assert.equal(endpoint, "https://models.company.internal/v1");
    assert.equal(key, "test-hidden-key");
    return ["company-model"];
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(plainText(frame.join("\n")), /1 modelli rilevati/);
  assert.equal(answers.length, 0, "automatic discovery should not ask for model IDs");
  stdin.emit("data", "\r");
  assert.equal(await automatic, true);
  assert.deepEqual(providers.get("custom-corporate-gateway")?.models, ["company-model"]);
  answers.push("Cancelled", "https://cancelled.example/v1");
  assert.equal(await showCustomProviderMenu(options), false);
  assert.equal(loadCustomProviders(env).length, 2);
});
