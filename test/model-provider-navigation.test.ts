import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

test("model search precedes vertical providers, with hover, independent scrolling and Tab navigation", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 32], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [];
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
  const providers = Array.from({ length: 12 }, (_, index) => ({ label: `Provider ${index}`, option: { value: -index - 1, label: `P${index}`, detail: "" } }));
  const open = () => selectOption({ title: "Models", modelList: true, fullHeight: true, filterable: true, theme,
    options: [{ value: 99, label: "Model 99", detail: "" }], terminalColumns: () => 100,
    modelControls: { providers, connect: { value: -99, label: "Connect", detail: "" }, efforts: () => [""], effort: () => "", onEffort() {} },
    ctl: { pause() {}, resume() {}, write() {}, setOverlay(lines) { frame = lines ?? []; } } });
  let pending = open();
  const first = frame.findIndex(line => plainText(line).includes("Provider 0"));
  assert.ok(first > 1); assert.match(plainText(frame[1]!), /Cerca|Search/);
  stdin.emit("data", `\x1b[<35;8;${first + 1}M`);
  assert.match(frame[first]!, /48;2;255;255;255/);
  stdin.emit("data", `\x1b[<65;8;${first + 1}M`);
  assert.doesNotMatch(plainText(frame.join("\n")), /Provider 0\b/);
  assert.match(plainText(frame.join("\n")), /Model 99/);
  stdin.emit("data", "\t\x1b[F\r");
  assert.equal((await pending)?.value, -12);
  pending = open();
  stdin.emit("data", "\t\t\r");
  assert.equal((await pending)?.value, 99);
});

test("arrows cross provider/model sections, reveal providers outside the viewport and preserve search", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 24], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  const controller = new AbortController(); t.after(() => controller.abort());
  let frame: string[] = [];
  const controls = { providers: Array.from({ length: 10 }, (_, index) => ({ label: `Provider ${index}`, option: { label: `Provider ${index}`, detail: "", value: `provider-${index}` } })),
    connect: { label: "Connect", detail: "", value: "connect" }, efforts: () => [""], effort: () => "", onEffort() {} };
  const options = { title: "Models", options: [{ label: "Model first", detail: "", value: "model" }], modelList: true, fullHeight: true,
    modelControls: controls, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), signal: controller.signal, terminalColumns: () => 100,
    ctl: { pause() {}, resume() {}, write() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; } } };
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const first = selectOption(options);
  await press("\x1b[A"); assert.match(plainText(frame.join("\n")), /Provider 9/);
  await press("\x1b[B"); await press("\r"); assert.equal((await first)?.value, "model");
  const second = selectOption(options);
  await press("\x1b[A"); await press("\x1b[A"); await press("\r");
  assert.equal((await second)?.value, "provider-8");
});
