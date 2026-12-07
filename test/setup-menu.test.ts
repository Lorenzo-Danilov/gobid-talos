import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import { needsSetup, completeSetup } from "../src/tui/setup-state.js";
import { showSetupMenu } from "../src/tui/setup-menu.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { InputControl } from "../src/tui/repl.js";
import { plainText } from "../src/tui/terminal-text.js";
import { BottomInput } from "../src/tui/bottom-input.js";

test("setup completion persists once, preserves other fields and respects headless/host/test opt-outs", t => {
  const root = mkdtempSync(join(tmpdir(), "setup-state-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { TALOS_CONFIG_DIR: root };
  assert.equal(needsSetup(env, true), true);
  assert.equal(needsSetup(env, false), false);
  for (const key of ["TALOS_NO_ONBOARDING", "TALOS_NO_GLOBAL_CONFIG"]) assert.equal(needsSetup({ ...env, [key]: "1" }, true), false);
  writeFileSync(join(root, "setup.json"), JSON.stringify({ unrelated: "preserved" }));
  assert.equal(completeSetup(env, "fixture/model"), true);
  assert.equal(needsSetup(env, true), false);
  assert.equal(JSON.parse(readFileSync(join(root, "setup.json"), "utf8")).unrelated, "preserved");
  writeFileSync(join(root, "setup.json"), "{broken");
  assert.equal(needsSetup(env, true), true);
  assert.equal(completeSetup(env, "fixture/model"), false);
  assert.equal(readFileSync(join(root, "setup.json"), "utf8"), "{broken");
});

test("setup requires a selected model, persists explicit completion and lets users defer without entering chat", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  const root = mkdtempSync(join(tmpdir(), "setup-menu-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { TALOS_CONFIG_DIR: root };
  const harness = { env, config: { cwd: root, model: "unknown", effort: "medium", permMode: "normal" },
    providers: { resolve: (model: string) => model === "fixture/model" ? {} : undefined } } as unknown as Harness;
  let frame: string[] = [], chosen = 0;
  const controller = new AbortController(); t.after(() => controller.abort());
  const opts = { harness, theme: () => makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: controller.signal,
    themeName: () => "gobidgroup-dark", connect: async () => {}, chooseTheme: async () => true,
    chooseModel: async () => { chosen++; harness.config = { ...harness.config, model: "fixture/model" }; },
    ctl: { pause() {}, resume() {}, write() { assert.fail("onboarding must stay in panels"); }, setOverlay(lines: string[] | null) { if (lines) frame = lines; } } as unknown as InputControl };
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const pending = showSetupMenu(opts);
  await press("\r");
  await press("\x1b[B"); await press("\r");
  assert.equal(chosen, 1); assert.match(plainText(frame.join("\n")), /fixture\/model/);
  assert.equal(existsSync(join(root, "setup.json")), false);
  await press("\r"); await press("\r"); await press("\r");
  assert.equal(await pending, true); assert.equal(needsSetup(env, true), false);
  assert.equal(JSON.parse(readFileSync(join(root, "config.json"), "utf8")).model, "fixture/model");
  assert.equal(existsSync(join(root, "AGENTS.md")), false);
  const secondRoot = mkdtempSync(join(tmpdir(), "setup-later-")); t.after(() => rmSync(secondRoot, { recursive: true, force: true }));
  const deferred = showSetupMenu({ ...opts, harness: { ...harness, env: { TALOS_CONFIG_DIR: secondRoot } } as Harness });
  await press("\x1b[F"); await press("\r"); assert.equal(await deferred, false);
  assert.equal(needsSetup({ TALOS_CONFIG_DIR: secondRoot }, true), true);
});

test("startup UI is exclusive and does not weaken the external slash-command restriction", async t => {
  const write = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  const input = new BottomInput({ promptText: () => "› ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => assert.fail("startup UI must not call the agent"), onQuit() {} });
  const probe = input as unknown as { active: boolean; running: boolean; render(): void };
  probe.active = true; probe.render = () => {};
  t.after(() => { input.requestQuit(); stdout.write = write; });
  let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  const pending = input.runStartup(async signal => { assert.equal(signal.aborted, false); await hold; });
  assert.equal(probe.running, true);
  assert.equal(input.submitExternal("/setup"), false);
  await input.runStartup(async () => assert.fail("must not start a second startup task"));
  finish(); await pending; assert.equal(probe.running, false);
});
