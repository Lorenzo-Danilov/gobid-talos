import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

test("typing filters the list, arrows skip section headers and a background refresh keeps the selection", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 24], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  const controller = new AbortController(); t.after(() => controller.abort());
  let frame: string[] = [];
  const options = [
    { key: "a1", label: "alpha-one", detail: "", group: "Anthropic", value: "a1", section: "Favorites" },
    { key: "a2", label: "alpha-two", detail: "", group: "Anthropic", value: "a2", section: "Favorites" },
    { key: "b1", label: "beta-one", detail: "", group: "OpenAI", value: "b1" },
  ];
  let live = options;
  const config = { title: "Models", options, modelList: true, fullHeight: true, filterable: true,
    modelControls: { connect: { label: "Connect", detail: "", value: "connect" } },
    theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), signal: controller.signal, terminalColumns: () => 100,
    ctl: { pause() {}, resume() {}, write() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; } } };
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };

  const first = selectOption(config);
  assert.match(plainText(frame.join("\n")), /Favorites[\s\S]*alpha-one[\s\S]*alpha-two[\s\S]*(All models|Tutti i modelli)[\s\S]*beta-one/);
  await press("\x1b[B"); await press("\x1b[B"); await press("\r");
  assert.equal((await first)?.value, "b1", "two arrows from the first model cross the section header");

  const refreshed = selectOption({ ...config, refreshOptions: () => live });
  await press("\x1b[B"); await press("\x1b[B");
  live = [{ key: "new", label: "gamma-new", detail: "", group: "OpenAI", value: "new" }, ...options.map(option => ({ ...option }))];
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.match(plainText(frame.join("\n")), /gamma-new/);
  await press("\r");
  assert.equal((await refreshed)?.value, "b1", "new rows from a refresh must not move the selection");

  const second = selectOption(config);
  for (const letter of "beta") await press(letter);
  assert.match(plainText(frame[1]!), /beta/);
  assert.match(plainText(frame.join("\n")), /beta-one.*OpenAI/);
  assert.doesNotMatch(plainText(frame.join("\n")), /alpha/);
  await press("\x1b[A"); await press("\r");
  assert.equal((await second)?.value, "b1");
});
