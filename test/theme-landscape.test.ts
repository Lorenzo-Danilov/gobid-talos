import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_THEMES, GOBIDGROUP_ACQUA, GOBIDGROUP_DARK, GOBIDGROUP_WHITE, colorRgb } from "../src/tui/theme.js";
import { DEFAULT_PALETTE, panelPixels } from "../src/tui/pet-landscape.js";
import { themeLandscapePalette } from "../src/tui/theme-landscape.js";
import { skySidebarRows } from "../src/tui/sky-sidebar.js";
import { plainText } from "../src/tui/terminal-text.js";
import { luminance } from "../src/tui/rgb.js";

const contrast = (a: readonly [number, number, number], b: readonly [number, number, number]): number => {
  const x = luminance(a) + 0.05, y = luminance(b) + 0.05;
  return Math.max(x, y) / Math.min(x, y);
};

test("without a theme the start screen palette is kept", () => {
  assert.equal(themeLandscapePalette(undefined), DEFAULT_PALETTE);
});

test("dark themes get a night sky and light themes a day sky, written with the theme text colour", () => {
  for (const spec of BUILTIN_THEMES) {
    const palette = themeLandscapePalette(spec), text = colorRgb(spec, spec.colors.text)!;
    assert.deepEqual(palette.ink, text, `${spec.name}: ink is the theme text`);
    const dark = spec.mode === "dark";
    for (const sky of [palette.skyTop, palette.skyMid, palette.skyLow]) {
      assert.ok(dark ? luminance(sky) < 0.1 : luminance(sky) > 0.4, `${spec.name}: ${dark ? "night" : "day"} sky ${sky}`);
      assert.ok(contrast(palette.ink!, sky) >= 7, `${spec.name}: text stays readable on ${sky}`);
    }
  }
});

test("the night sky leans towards the theme accent", () => {
  const acqua = themeLandscapePalette(GOBIDGROUP_ACQUA);
  assert.ok(acqua.skyLow[2] > acqua.skyLow[0] && acqua.skyLow[1] > acqua.skyLow[0], `acqua sky is blue-green: ${acqua.skyLow}`);
  assert.notDeepEqual(themeLandscapePalette(GOBIDGROUP_DARK).skyTop, DEFAULT_PALETTE.skyTop, "pure black no longer shows the lime day sky");
});

test("stars and pines use the palette colours instead of the fixed dark ink", () => {
  const palette = themeLandscapePalette(GOBIDGROUP_DARK);
  const pixels = panelPixels(200, 60, undefined, palette).flat().map(c => c.join());
  assert.ok(pixels.includes(palette.sprite!.join()), "pines take the sprite colour");
});

test("the sidebar rows are painted with the theme sky and keep their text", () => {
  const rows = skySidebarRows(["  GOBIDGROUP TALOS", "", "  gobid-talos"], 30, themeLandscapePalette(GOBIDGROUP_WHITE));
  assert.ok(plainText(rows[0]!).includes("GOBIDGROUP TALOS"));
  const ink = themeLandscapePalette(GOBIDGROUP_WHITE).ink!;
  assert.ok(rows[2]!.includes(`38;2;${ink.join(";")}m`), "default text takes the theme ink");
});
