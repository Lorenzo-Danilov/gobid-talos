import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { setupScene } from "../src/tui/setup-scenes.js";
import { sceneLayout, scenePanel } from "../src/tui/scene-panel.js";
import { BUILTIN_THEMES } from "../src/tui/theme.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { InputControl } from "../src/tui/repl.js";
import { pixelScene, renderPixelScene } from "../src/tui/setup-pixels.js";

test("each built-in theme has distinct artwork bounded by terminal dimensions", () => {
  const illustrations = new Set<string>();
  for (const spec of BUILTIN_THEMES) {
    const theme = makeTheme(DEFAULT_UI, spec);
    const scene = pixelScene(spec.name);
    illustrations.add(scene.pixels.join(""));
    assert.equal(scene.pixels.length, scene.width * scene.height);
    assert.ok(new Set(scene.pixels).size >= 5);
    const rendered = renderPixelScene(scene, 40, 12);
    assert.equal(rendered.length, 12);
    assert.ok(rendered.every(line => /^▀+$/.test(plainText(line)) && terminalWidth(line) === 40));
    assert.ok(rendered.every(line => line.includes("\x1b[38;2;") && line.includes("\x1b[48;2;") && line.endsWith("\x1b[0m")));
    for (const width of [24, 32, 48]) for (const height of [5, 7, 16]) {
      const frame = setupScene(spec.name, theme, width, height);
      assert.ok(frame.length <= height);
      assert.ok(frame.every(line => terminalWidth(line) <= width));
    }
    assert.deepEqual(setupScene(spec.name, theme, 23), []);
    assert.deepEqual(setupScene(spec.name, theme, 48, 4), []);
  }
  assert.equal(illustrations.size, BUILTIN_THEMES.length);
  assert.deepEqual(pixelScene("custom"), pixelScene("gobidgroup-dark"));
  assert.deepEqual(renderPixelScene(pixelScene("gobidgroup-lime"), 0, 12), []);
});

test("scene panel reserves artwork space, updates the scene and adapts after resize", t => {
  const previousRows = Object.getOwnPropertyDescriptor(stdout, "rows");
  Object.defineProperty(stdout, "rows", { configurable: true, value: 30 });
  t.after(() => previousRows ? Object.defineProperty(stdout, "rows", previousRows) : Reflect.deleteProperty(stdout, "rows"));
  let columns = 140, name = "gobidgroup-lime", frame: string[] | null = null;
  const control = { setOverlay(lines: string[] | null) { frame = lines; } } as unknown as InputControl;
  const panel = scenePanel(control, { columns: () => columns, name: () => name,
    theme: () => makeTheme(DEFAULT_UI, BUILTIN_THEMES.find(spec => spec.name === name)) });
  const draw = () => panel.ctl.setOverlay(Array.from({ length: 29 }, (_, i) => i === 0 ? "Setup" : ""));
  draw();
  assert.ok(panel.terminalColumns() < columns);
  assert.match(plainText(frame!.join("\n")), /LIME/);
  assert.ok(frame!.every(line => terminalWidth(line) < columns));
  assert.deepEqual(panel.banner(panel.terminalColumns(), 30), []);
  name = "gobidgroup-acqua"; draw();
  assert.match(plainText(frame!.join("\n")), /ACQUA/);
  columns = 80; draw();
  assert.equal(panel.terminalColumns(), columns);
  assert.doesNotMatch(plainText(frame!.join("\n")), /ACQUA/);
  assert.match(plainText(panel.banner(columns, 30).join("\n")), /ACQUA/);
  assert.deepEqual(panel.banner(columns, 18), []);
  assert.equal(sceneLayout(140, 18).artWidth, 0);
  panel.ctl.setOverlay(null); assert.equal(frame, null);
});
