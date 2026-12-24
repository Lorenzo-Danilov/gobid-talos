import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption, renderSelector } from "../src/tui/selector.js";
import { settingSegments } from "../src/tui/setting-segments.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const levels = ["", "low", "medium", "high", "xhigh", "max"];

test("setting values use model-style segments and stay visible when compressed", () => {
  for (const width of [18, 28, 80]) {
    const rendered = settingSegments(levels, "medium", width, theme);
    assert.ok(terminalWidth(rendered.text) <= width);
    assert.match(plainText(rendered.text), /medium/);
    assert.ok(rendered.hits.some(hit => hit.value === "medium"));
  }
  const frame = renderSelector({ title: "/settings", commandList: true, striped: true, coloredRows: true, accentRows: true,
    rowControls: { values: () => levels, current: () => "medium", change() {} },
    options: [{ label: "Ragionamento", detail: "Intensità del ragionamento", value: "effort" }],
    index: 0, pageSize: 15, columns: 100, rows: 24, theme });
  const chosen = frame.find(row => plainText(row).startsWith("›"))!;
  assert.match(plainText(chosen), /medium/);
  assert.match(plainText(frame.at(-3)!), /Intensità/);
  assert.match(plainText(frame.at(-1)!), /←→\s+regola/);
});

test("arrows apply setting changes without closing; Enter opens action rows", async t => {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  let current = "low", frame: string[] = [];
  const changes: string[] = [];
  const pending = selectOption({ title: "/settings", commandList: true, signal: controller.signal,
    options: [{ label: "Ragionamento", detail: "Intensità", value: "effort" }, { label: "Provider", detail: "Accessi", value: "provider" }],
    rowControls: { values: option => option.value === "effort" ? levels : [], current: () => current,
      change: (_option, value) => { current = value; changes.push(value); } },
    theme, terminalColumns: () => 100,
    ctl: { pause() {}, resume() {}, write() { assert.fail("settings never enter chat"); }, setOverlay(lines) { if (lines) frame = lines; } },
  });
  const press = async (data: string) => { stdin.emit("data", data); await new Promise(resolve => setImmediate(resolve)); };
  await press("\x1b[C"); assert.equal(current, "medium");
  await press("\x1b[D"); assert.equal(current, "low");
  const at = frame.findIndex(row => plainText(row).startsWith("›")), line = plainText(frame[at]!);
  const high = line.indexOf("high");
  assert.ok(high >= 0);
  const column = terminalWidth(line.slice(0, high)) + 1;
  await press(`\x1b[<0;${column};${at + 1}M`);
  assert.equal(current, "high");
  await press("\r"); assert.match(plainText(frame.join("\n")), /Ragionamento/);
  await press("\x1b[B"); await press("\r");
  assert.equal((await pending)?.value, "provider");
  assert.deepEqual(changes, ["medium", "low", "high"]);
});
