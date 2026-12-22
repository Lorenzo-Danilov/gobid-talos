import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_THEMES, findTheme } from "../src/tui/theme.js";
import { DEFAULT_MEMORY_PALETTE, memoryPalette } from "../src/tui/memory-palette.js";
import { makeTheme } from "../src/tui/branding.js";
import { buildConfig } from "../src/core/config.js";
import { memoryCard } from "../src/tui/memory-card.js";
import { MemoryModalScreen } from "../src/tui/memory-modal.js";

const rgb = (code: string, layer: 38 | 48): number[] => {
  const match = new RegExp(`\\x1b\\[${layer};2;(\\d+);(\\d+);(\\d+)m`).exec(code);
  assert.ok(match, `no ${layer} color in ${JSON.stringify(code)}`);
  return match.slice(1).map(Number);
};
const grey = (c: number[]): boolean => Math.max(...c) - Math.min(...c) <= 6;
const light = (c: number[]): number => (c[0]! + c[1]! + c[2]!) / 3;
const ui = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } }).ui;
const input = { name: "m", type: "project", description: "d", body: "Vedi [[altra]].\nuno\ndue\ntre\nquattro" };

test("the black theme gives grey panels over black shades, white text and grey buttons with yellow labels", () => {
  const spec = findTheme(BUILTIN_THEMES, "gobidgroup-dark")!;
  const palette = memoryPalette(spec);
  for (const code of [palette.panel, palette.header]) { const c = rgb(code, 48); assert.ok(grey(c)); assert.ok(light(c) > 10 && light(c) < 60); }
  assert.ok(light(rgb(palette.header, 48)) > light(rgb(palette.panel, 48)), "the header band is a lighter grey");
  assert.ok(grey(rgb(palette.chip, 48)));
  const button = rgb(palette.button, 48);
  assert.ok(grey(button) && light(button) > light(rgb(palette.panel, 48)), "grey buttons");
  assert.ok(!grey(rgb(palette.button, 38)) && light(rgb(palette.button, 38)) > 150, "yellow label on the grey button");
  assert.ok(!grey(rgb(palette.link, 38)), "links are yellow highlights");
});

test("every builtin theme gets a matching palette: light themes stay light, dark themes stay dark, buttons follow the theme selection", () => {
  for (const spec of BUILTIN_THEMES) {
    const palette = memoryPalette(spec);
    const panel = light(rgb(palette.panel, 48)), text = light(rgb(palette.text, 38));
    if (spec.mode === "light") assert.ok(panel > 180 && text < 90, spec.name);
    else assert.ok(panel < 90 && text > 160, spec.name);
    assert.ok(Math.abs(light(rgb(palette.button, 48)) - light(rgb(palette.button, 38))) > 80, `${spec.name}: readable button`);
  }
  assert.equal(memoryPalette(undefined), DEFAULT_MEMORY_PALETTE);
});

test("the chat card and the window use the active theme palette", () => {
  const spec = findTheme(BUILTIN_THEMES, "gobidgroup-white")!;
  const theme = makeTheme(ui, spec);
  assert.ok(theme.memory);
  const card = memoryCard(input, 80, theme, { href: "talos-detail:1" })!;
  assert.ok(card.preview[0]!.includes(theme.memory!.header));
  assert.ok(card.preview.at(-1)!.includes(theme.memory!.panel));
  assert.ok(card.button!.includes(theme.memory!.panel) && !card.button!.includes(theme.memory!.button));
  const screen = new MemoryModalScreen({ start: { name: "m", title: "m", description: "d", type: "project", body: "x" }, render: body => [body], palette: () => theme.memory! });
  const rows = screen.render(90, 24).join("\n");
  assert.ok(rows.includes(theme.memory!.header) && rows.includes(theme.memory!.panel) && rows.includes(theme.memory!.button));
  assert.ok(!rows.includes(DEFAULT_MEMORY_PALETTE.panel));
});
