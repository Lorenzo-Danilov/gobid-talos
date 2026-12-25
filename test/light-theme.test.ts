import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { buttonPalette, renderLinkButtons } from "../src/tui/link-button.js";
import { renderPermissionPanel } from "../src/tui/permission-panel.js";
import { DEFAULT_PALETTE, panelPixels } from "../src/tui/pet-landscape.js";
import type { Rgb } from "../src/tui/rgb.js";
import { rowEdge } from "../src/tui/row-edge.js";
import { skySidebarTheme } from "../src/tui/sky-sidebar.js";
import { skyWelcome } from "../src/tui/sky-welcome.js";
import { themeLandscapePalette, welcomePalette } from "../src/tui/theme-landscape.js";
import { BUILTIN_THEMES, GOBIDGROUP_DARK, GOBIDGROUP_LIME, GOBIDGROUP_WHITE, colorRgb } from "../src/tui/theme.js";
import { luminance } from "../src/tui/rgb.js";

const LIGHT = BUILTIN_THEMES.filter(spec => spec.mode === "light");
const rgb = (text: string, kind: 38 | 48): Rgb => {
  const match = new RegExp(`\\x1b\\[${kind};2;(\\d+);(\\d+);(\\d+)m`).exec(text);
  assert.ok(match, JSON.stringify(text));
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};
const contrast = (a: Rgb, b: Rgb): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

test("light themes have light, readable buttons", () => {
  for (const spec of LIGHT) {
    const palette = buttonPalette(spec);
    for (const kind of ["face", "context"] as const) {
      const face = palette[kind]!;
      assert.ok(luminance(rgb(face, 48)) > 0.5, `${spec.name} ${kind} is light`);
      assert.ok(contrast(rgb(face, 38), rgb(face, 48)) >= 4.5, `${spec.name} ${kind} is readable`);
    }
    const link = "\x1b]8;;talos-context:compaction\x1b\\[ Auto ]\x1b]8;;\x1b\\";
    assert.ok(renderLinkButtons([link], undefined, palette).rows[0]!.includes(palette.context!));
  }
});

test("the light sidebar takes the yellow of notifications and keeps every text readable", () => {
  for (const spec of LIGHT) {
    const palette = themeLandscapePalette(spec);
    assert.deepEqual(palette.skyTop, colorRgb(spec, spec.colors.selectedBg));
    const theme = skySidebarTheme(makeTheme(DEFAULT_UI, spec), palette);
    for (const paint of ["muted", "dark", "dim", "green", "red", "yellow"] as const) for (const sky of [palette.skyTop, palette.skyMid, palette.skyLow])
      assert.ok(contrast(rgb(theme[paint]("x"), 38), sky) >= 4.5, `${spec.name} ${paint} on ${sky}`);
    assert.ok(contrast(rgb(makeTheme(DEFAULT_UI, spec).accent("x"), 38), palette.skyTop) >= 4.5);
    assert.ok(panelPixels(40, 60, undefined, palette).at(-1)!.every(cell => luminance(cell) > 0.2), "the ground is not black");
  }
});

test("the start screen loses the black ground only on light themes", () => {
  assert.equal(welcomePalette(GOBIDGROUP_LIME), DEFAULT_PALETTE);
  assert.deepEqual(skyWelcome(100, 30, 40, welcomePalette(GOBIDGROUP_LIME)), skyWelcome(100, 30, 40));
  assert.notEqual(skyWelcome(100, 30, 40, welcomePalette(GOBIDGROUP_WHITE)).at(-1), skyWelcome(100, 30, 40).at(-1));
});

test("no text falls back to the terminal default color", () => {
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_WHITE);
  const { lines } = renderPermissionPanel({ title: "bash", command: "npm test", options: [{ label: "Si", detail: "" }], index: 0, columns: 80, rows: 24, theme });
  for (const line of lines) assert.doesNotMatch(theme.surface!(line), /\x1b\[[34]9m/);
});

test("the last terminal column continues the row instead of showing the terminal background", () => {
  assert.equal(rowEdge("\x1b[48;2;1;2;3mciao\x1b[0m", 80), "\x1b[80G\x1b[48;2;1;2;3m \x1b[0m");
  assert.equal(rowEdge("\x1b[38;2;4;5;6m\x1b[48;2;1;2;3m▀\x1b[0m\x1b]8;;\x1b\\", 9), "\x1b[9G\x1b[38;2;4;5;6m\x1b[48;2;1;2;3m▀\x1b[0m");
  assert.equal(rowEdge("", 9), "");
});
