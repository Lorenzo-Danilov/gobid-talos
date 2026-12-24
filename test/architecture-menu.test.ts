import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { buildArchitectureMap } from "../src/gobidgroup/architecture-map.js";
import { architectureRows, showArchitectureMenu } from "../src/tui/architecture-menu.js";
import { renderSelector } from "../src/tui/selector.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { InputControl } from "../src/tui/repl.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const map = buildArchitectureMap([
  { path: "src/core/main.ts", source: "import {run} from '../tools/run.js'; export const main=run;" },
  { path: "src/tools/run.ts", source: "import {main} from '../core/main.js'; import fs from 'node:fs'; export const run=main;" },
], { rootName: "demo" });
const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);

test("architecture tables preserve dependency counts and fit narrow and wide panel layouts", () => {
  for (const columns of [20, 50, 100, 180]) {
    for (const section of ["modules", "dependencies", "cycles", "entry", "hotspots", "external"] as const) {
      const options = architectureRows(map, section, columns);
      const frame = renderSelector({ title: "/arch", commandList: true, striped: true, options, index: 0, pageSize: 8, columns, theme });
      assert.ok(frame.every(line => terminalWidth(line) <= columns));
    }
    const rows = architectureRows(map, "modules", columns);
    assert.equal(rows.length, map.modules.length);
    assert.match(rows[0]!.detail, /rig(?:a|he)/);
    assert.equal(architectureRows(map, "dependencies", columns).length, map.dependencies.length);
  }
});

test("architecture opens section and module panels without dumping the map into chat", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, write() { assert.fail("architecture panels must not enter chat"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; } } as unknown as InputControl;
  const controller = new AbortController(); t.after(() => controller.abort());
  const pending = showArchitectureMenu(map, { ctl, theme, terminalColumns: () => 100, signal: controller.signal });
  const text = () => plainText(frame.join("\n"));
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  assert.equal(frame.length, 29); assert.match(text(), /Struttura del progetto · demo/);
  assert.match(text(), /Dipendenze interne/); assert.doesNotMatch(text(), /arch close/);
  await press("\r"); assert.match(text(), /src\/core/); assert.match(text(), /rig(?:a|he)/);
  await press("\r"); assert.match(text(), /Export/); assert.match(text(), /→ src\/tools/);
  await press("\x03"); await press("\x03");
  assert.match(text(), /Struttura del progetto · demo/);
  controller.abort(); await pending;
});
