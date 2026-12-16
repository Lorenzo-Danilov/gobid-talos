import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import type { InputControl } from "../src/tui/repl.js";
import { showSkillsMenu } from "../src/tui/skills-menu.js";
import { selectorOverlayTop } from "../src/tui/selector-mouse.js";
import { plainText } from "../src/tui/terminal-text.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

test("clicking a skill opens its actions, instructions stay in a panel, and explicit use returns its invocation", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = []; let prompts = 0;
  const ctl = { pause() {}, resume() {}, write() { assert.fail("skill browsing must not enter the conversation"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; }, promptInput: async () => { prompts++; return "only staged files"; } } as unknown as InputControl;
  const skill = { name: "commit-helper", description: "Prepare a commit", path: "/skills/commit-helper/SKILL.md", body: "Inspect staged files and write the commit message.", allowedTools: null, disableModelInvocation: false };
  const controller = new AbortController(); t.after(() => controller.abort());
  const options = { skills: [skill], commandsEnabled: true, title: "Skills", ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: controller.signal };
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const pending = showSkillsMenu(options);
  const row = frame.findIndex(line => plainText(line).includes("commit-helper"));
  await press(`\x1b[<0;10;${row + selectorOverlayTop(30, frame.length)}M`);
  assert.match(plainText(frame.join("\n")), /Usa skill/);
  assert.equal(prompts, 0);
  await press("\x1b[B"); await press("\r");
  assert.match(plainText(frame.join("\n")), /Inspect staged files/);
  assert.equal(prompts, 0);
  await press("\r"); await press("\r");
  assert.equal(await pending, "/skill:commit-helper only staged files");
  const restricted = showSkillsMenu({ ...options, commandsEnabled: false });
  await press("\r");
  assert.doesNotMatch(plainText(frame.join("\n")), /Usa skill/);
  assert.match(plainText(frame.join("\n")), /Leggi istruzioni/);
  controller.abort(); assert.equal(await restricted, null);
});

test("the skills list offers an import entry that refreshes the list with the imported skills", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, write() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; } } as unknown as InputControl;
  const skill = (name: string) => ({ name, description: `About ${name}`, path: `/skills/${name}/SKILL.md`, body: "Do it.", allowedTools: null, disableModelInvocation: false });
  const controller = new AbortController(); t.after(() => controller.abort());
  let imports = 0;
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const pending = showSkillsMenu({ skills: [skill("commit-helper")], commandsEnabled: true, title: "Skills", ctl,
    theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: controller.signal,
    onImport: async () => { imports++; return [skill("commit-helper"), skill("review-pr")]; } });
  assert.match(plainText(frame.join("\n")), /\[ Importa skill \]/);
  assert.doesNotMatch(plainText(frame.join("\n")), /review-pr/);
  await press("\r"); await new Promise(resolve => setImmediate(resolve));
  assert.equal(imports, 1);
  assert.match(plainText(frame.join("\n")), /review-pr/);
  controller.abort(); assert.equal(await pending, null);
});
