import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdout } from "node:process";
import { buildConfig } from "../src/core/config.js";
import { registerCoreConfiguration } from "../src/core/configuration-rows.js";
import { PREFERENCE_KEYS } from "../src/core/preference-rows.js";
import { parseWheelSpeed } from "../src/core/ui-preferences.js";
import { ConfigurationRegistry } from "../src/extensions/configuration.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { BottomInput, INTERACTIVE_MOUSE_MODE } from "../src/tui/bottom-input.js";
import { preferenceSettings } from "../src/tui/preference-settings.js";
import { cursorStyle, messageLabel, useUiPreferences, wheelLines } from "../src/tui/ui-preferences.js";

test("/config offers every preference, saves it and refuses values that make no sense", async () => {
  const env: NodeJS.ProcessEnv = { TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-preferences-")) };
  let config = buildConfig({ cwd: process.cwd(), env });
  const registry = new ConfigurationRegistry(new MiddlewareRegistry());
  registerCoreConfiguration(registry, { get: () => config, set: next => { config = next; }, model: () => {}, providers: () => ({}) as never, env });
  const options = { signal: new AbortController().signal, origin: { kind: "composer" }, confirm: async () => true };
  assert.deepEqual(preferenceSettings().map(option => option.value).toSorted(), [...PREFERENCE_KEYS].toSorted());
  for (const [key, value] of [["wheelSpeed", "8"], ["cursorShape", "bar"], ["mouse", false], ["timestamps", true]] as const) await registry.set({ key, value }, options);
  const saved = buildConfig({ cwd: process.cwd(), env }).ui;
  assert.deepEqual([saved.wheelSpeed, saved.cursorShape, saved.mouse, saved.timestamps], [8, "bar", false, true]);
  assert.equal(config.ui.wheelSpeed, 8); assert.equal(JSON.parse(readFileSync(join(env["TALOS_CONFIG_DIR"]!, "config.json"), "utf8")).ui.cursorShape, "bar");
  await assert.rejects(registry.set({ key: "wheelSpeed", value: "900" }, options));
  assert.equal(parseWheelSpeed("0"), undefined); assert.equal(parseWheelSpeed(2.5), undefined); assert.equal(parseWheelSpeed(20), 20);
});

test("times, cursor and wheel follow the preferences and stay as before when nothing is chosen", t => {
  t.after(() => useUiPreferences({}));
  const at = new Date(2026, 4, 3, 9, 5).getTime();
  assert.equal(messageLabel(at, "Coda", at), "Coda"); assert.equal(messageLabel(at, undefined, at), undefined); assert.equal(cursorStyle(undefined), "\x1b[2 q"); assert.equal(cursorStyle("insert"), "\x1b[6 q"); assert.equal(wheelLines(), 4);
  useUiPreferences({ timestamps: true, cursorShape: "underline", wheelSpeed: 2 });
  assert.equal(messageLabel(at, "Coda", at), "09:05 Coda"); assert.equal(messageLabel(at, undefined, at + 86_400_000), "03/05 09:05"); assert.equal(messageLabel(0), undefined);
  assert.equal(cursorStyle(undefined), "\x1b[4 q"); assert.equal(cursorStyle("insert"), "\x1b[4 q"); assert.equal(cursorStyle("normal"), "\x1b[2 q"); assert.equal(wheelLines(), 2);
});

test("with the mouse off Talos leaves clicks and selection to the terminal", t => {
  const written: string[] = [], write = stdout.write;
  t.after(() => { stdout.write = write; useUiPreferences({}); });
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; render(): void; trackHover(on: boolean): void };
  probe.active = true; probe.render = () => {}; stdout.write = (text => { written.push(String(text)); return true; }) as typeof stdout.write;
  input.applyPreferences(); assert.ok(written.join("").includes(INTERACTIVE_MOUSE_MODE)); written.length = 0;
  useUiPreferences({ mouse: false }); input.applyPreferences(); probe.trackHover(true);
  stdout.write = write; probe.active = false;
  assert.doesNotMatch(written.join(""), /\[\?100[0-6]h/); assert.match(written.join(""), /\[\?1002l/);
});
