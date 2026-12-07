import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { showThemeMenu, themeLabel, themeMenuOrder } from "../src/tui/theme-menu.js";
import { BUILTIN_THEMES, GOBIDGROUP_LIGHT, tokenAnsi } from "../src/tui/theme.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { InputControl } from "../src/tui/repl.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";

test("light viewport paints even empty rows, restores its base after nested resets and redraws on appearance changes", t => {
  const write = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_LIGHT);
  let appearance = "light";
  const input = new BottomInput({ promptText: () => "› ", footerLines: () => [theme.silver("footer")], hint: () => "", completion: () => null,
    surfaceStyle: line => theme.surface!(line), appearanceKey: () => appearance, onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; cols(): number; rows(): number; paintedRows: readonly string[]; render(): void; appearanceKey: string };
  probe.active = true; probe.cols = () => 60; probe.rows = () => 24;
  t.after(() => { input.requestQuit(); stdout.write = write; });
  probe.render();
  assert.ok(probe.paintedRows.every(line => line.includes(tokenAnsi(GOBIDGROUP_LIGHT, "background", true))));
  assert.ok(probe.paintedRows.every(line => terminalWidth(line) === 59));
  assert.ok(theme.surface!(theme.muted("label") + " plain").includes("\x1b[0m" + tokenAnsi(GOBIDGROUP_LIGHT, "background", true)));
  appearance = "changed"; probe.render(); assert.equal(probe.appearanceKey, "changed");
});

test("light theme preview paints its own background and applies only after explicit selection", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, write() { assert.fail("theme preview must not enter the conversation"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; } } as unknown as InputControl;
  const controller = new AbortController(); t.after(() => controller.abort());
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const pending = showThemeMenu({ available: BUILTIN_THEMES, current: "gobidgroup-dark", ui: DEFAULT_UI, ctl, terminalColumns: () => 100, signal: controller.signal });
  await press("\x1b[B"); await press("\r");
  assert.match(plainText(frame.join("\n")), /Applica tema/);
  assert.match(plainText(frame.join("\n")), /Anteprima del testo/);
  assert.ok(frame.every(line => line.includes(tokenAnsi(GOBIDGROUP_LIGHT, "background", true))));
  assert.ok(frame.every(line => terminalWidth(line) < 100));
  await press("\r"); assert.equal(await pending, "gobidgroup-light");
});

test("auto, white and dark are proposed first and the other themes are optional", async t => {
  const order = themeMenuOrder(BUILTIN_THEMES);
  assert.deepEqual(order.slice(0, 2).map(entry => entry.spec.name), ["gobidgroup-white", "gobidgroup-dark"]);
  assert.ok(order.slice(0, 2).every(entry => entry.recommended) && order.slice(2).every(entry => !entry.recommended));
  assert.equal(order.length, BUILTIN_THEMES.length);
  const dark = BUILTIN_THEMES.find(spec => spec.name === "gobidgroup-dark")!, white = BUILTIN_THEMES.find(spec => spec.name === "gobidgroup-white")!;
  assert.equal(dark.colors.background, "#000000", "dark is pure black, the inverse of white");
  assert.equal(white.colors.background, "#ffffff");
  assert.equal(themeLabel(dark), "Dark");
  assert.ok(BUILTIN_THEMES.every(spec => themeLabel(spec) !== "Graphite"));
  const lime = BUILTIN_THEMES.find(spec => spec.name === "gobidgroup-lime")!;
  assert.equal(lime.colors.background, "#171d18", "the optional colored themes keep their palette");
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; } } as unknown as InputControl;
  const controller = new AbortController(); t.after(() => controller.abort());
  const pending = showThemeMenu({ available: BUILTIN_THEMES, current: "auto", auto: GOBIDGROUP_LIGHT, ui: DEFAULT_UI, ctl,
    terminalColumns: () => 120, signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  const text = plainText(frame.join("\n"));
  const rows = ["Auto · consigliato", "White", "Dark", "Paper"].map(label => text.indexOf(label));
  assert.ok(rows.every(index => index >= 0), text);
  assert.ok(rows.every((index, i) => !i || index > rows[i - 1]!), "auto, white, dark come before the other themes");
  stdin.emit("data", "\r"); await new Promise(resolve => setImmediate(resolve));
  stdin.emit("data", "\r");
  assert.equal(await pending, "auto", "the cursor starts on auto");
});

test("auto entry previews the detected theme and returns auto", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; } } as unknown as InputControl;
  const controller = new AbortController(); t.after(() => controller.abort());
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const pending = showThemeMenu({ available: BUILTIN_THEMES, current: "gobidgroup-dark", auto: GOBIDGROUP_LIGHT, ui: DEFAULT_UI, ctl,
    terminalColumns: () => 100, signal: controller.signal });
  await press("\x1b[A"); await press("\x1b[A"); await press("\r");
  assert.match(plainText(frame.join("\n")), /Segue il terminale · White o Dark/);
  assert.ok(frame.every(line => line.includes(tokenAnsi(GOBIDGROUP_LIGHT, "background", true))));
  await press("\r"); assert.equal(await pending, "auto");
});

test("theme scenes follow keyboard selection and artwork clicks cannot apply a theme", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [], columns = 140;
  const ctl = { pause() {}, resume() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; } } as unknown as InputControl;
  const controller = new AbortController(); t.after(() => controller.abort());
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const pending = showThemeMenu({ available: BUILTIN_THEMES, current: "gobidgroup-dark", ui: DEFAULT_UI, ctl, terminalColumns: () => columns, signal: controller.signal });
  assert.match(plainText(frame.join("\n")), /DARK/);
  await press("\x1b[B");
  assert.match(plainText(frame.join("\n")), /LIGHT/);
  const before = plainText(frame.join("\n"));
  await press("\x1b[<0;120;7M");
  assert.equal(plainText(frame.join("\n")), before);
  columns = 80; stdout.emit("resize");
  const bannerRow = frame.findIndex(line => plainText(line).includes("LIGHT"));
  assert.ok(bannerRow >= 4);
  await press(`\x1b[<0;4;${bannerRow + 2}M`);
  assert.match(plainText(frame.join("\n")), /Cerca un tema/);
  assert.doesNotMatch(plainText(frame.join("\n")), /Applica tema/);
  await press("\x1b");
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(await pending, null);
});
