import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { chatAccents } from "../src/tui/chat-accents.js";
import { buttonPalette, chatButtonPalette } from "../src/tui/link-button.js";
import { memoryPalette } from "../src/tui/memory-palette.js";
import { panelPalette } from "../src/tui/panel-kit.js";
import type { Rgb } from "../src/tui/rgb.js";
import { skySidebarRows } from "../src/tui/sky-sidebar.js";
import { skyWelcome } from "../src/tui/sky-welcome.js";
import { BUILTIN_THEMES, colorRgb, GOBIDGROUP_DARK, type ThemeToken } from "../src/tui/theme.js";
import { themeColors, themeLandscapePalette, welcomePalette } from "../src/tui/theme-landscape.js";
import { contrastRatio } from "../src/tui/theme-recolor.js";

const spread = (color: Rgb): number => Math.max(...color) - Math.min(...color);
const colors = (text: string, layer: 38 | 48): Rgb[] => [...text.matchAll(new RegExp(`\\x1b\\[${layer};2;(\\d+);(\\d+);(\\d+)m`, "g"))].map(match => [Number(match[1]), Number(match[2]), Number(match[3])]);
const gray = (text: string, name: string): void => { for (const color of colors(text, 48)) assert.ok(spread(color) <= 4, `${name}: ${color}`); };

test("Dark surfaces are neutral gray, never tinted with yellow", () => {
  for (const token of ["background", "rowBg", "composerBg", "userMessageBg", "selectedBg", "toolDiffHeaderBg"] as ThemeToken[])
    assert.ok(spread(colorRgb(GOBIDGROUP_DARK, GOBIDGROUP_DARK.colors[token])!) <= 4, token);
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), chat = chatAccents(GOBIDGROUP_DARK);
  gray(theme.composerText!("x"), "composer"); gray(theme.chatText("x"), "message"); gray(theme.selected("x"), "selection");
  gray(chat.codeHeader("ts"), "code header"); gray(chat.inlineCode("x"), "inline code");
  assert.ok(spread(panelPalette(GOBIDGROUP_DARK).focus) <= 4, "panel focus");
  gray(skySidebarRows(["  progetto", "", ""], 30, themeLandscapePalette(GOBIDGROUP_DARK)).join(""), "sidebar");
});

test("Dark keeps yellow for highlights and leaves headings and details neutral", () => {
  const yellow = themeColors(GOBIDGROUP_DARK).accent, theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
  assert.deepEqual(colors(theme.selected("x"), 38)[0], yellow);
  assert.deepEqual(panelPalette(GOBIDGROUP_DARK).accent, yellow);
  assert.ok(memoryPalette(GOBIDGROUP_DARK).accent!.includes(yellow.join(";")));
  assert.ok(spread(colors(chatAccents(GOBIDGROUP_DARK).inlineCode("x"), 38)[0]!) > 80);
  assert.ok(spread(colors(theme.markdownHeading!("x"), 38)[0]!) <= 4);
  assert.ok(spread(colors(chatButtonPalette(GOBIDGROUP_DARK)!.details!, 38)[0]!) <= 4);
});

test("Dark selection, buttons and secondary text stay readable", () => {
  const { background } = themeColors(GOBIDGROUP_DARK), theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
  for (const text of [theme.selected("x"), buttonPalette(GOBIDGROUP_DARK).face, buttonPalette(GOBIDGROUP_DARK).hover])
    assert.ok(contrastRatio(colors(text, 38)[0]!, colors(text, 48)[0]!) >= 4.5, JSON.stringify(text));
  for (const token of ["text", "muted", "dim", "success", "warning", "error"] as ThemeToken[])
    assert.ok(contrastRatio(colorRgb(GOBIDGROUP_DARK, GOBIDGROUP_DARK.colors[token])!, background) >= 4.5, token);
});

test("the new chat is a gray night on Dark with readable text, other dark themes keep their colours", () => {
  const palette = welcomePalette(GOBIDGROUP_DARK), rows = skyWelcome(100, 30, 40, palette);
  assert.ok(rows.length);
  for (const sky of [palette.skyTop, palette.skyMid, palette.skyLow, palette.hill]) assert.ok(spread(sky) <= 4, String(sky));
  for (const sky of [palette.skyTop, palette.skyMid, palette.skyLow]) assert.ok(contrastRatio(palette.ink!, sky) >= 7);
  assert.deepEqual(palette.star, themeColors(GOBIDGROUP_DARK).accent);
  for (const spec of BUILTIN_THEMES) assert.equal(themeColors(spec).neutral, spec === GOBIDGROUP_DARK, spec.name);
});
