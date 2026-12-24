import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

test("readonly panels fill the terminal, scroll through all content and close with one Escape", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 24], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [], closed = false;
  const pending = selectOption({ title: "Project memory", commandList: true, messageView: true, initialDetails: true, wide: true, fullHeight: true,
    options: [{ label: "", detail: Array.from({ length: 80 }, (_, i) => `memory line ${i}`).join("\n"), value: "close" }],
    theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100,
    ctl: { pause() {}, resume() {}, write() { assert.fail("panels must not write to chat"); }, setOverlay(lines) { if (lines) frame = lines; else closed = true; } } });
  assert.equal(frame.length, 23);
  assert.match(plainText(frame[0]!), /◆ Project memory/); assert.match(plainText(frame.at(-2)!), /─/);
  assert.doesNotMatch(plainText(frame.join("\n")), /Search commands/);
  stdin.emit("data", "\x1b[F");
  assert.match(plainText(frame.join("\n")), /memory line 79/);
  stdin.emit("data", "\t");
  assert.match(plainText(frame.join("\n")), /memory line 79/);
  stdin.emit("data", "\x1b");
  await pending;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, true);
});
