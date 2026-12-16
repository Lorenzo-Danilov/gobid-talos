import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_THEMES, GOBIDGROUP_DARK, GOBIDGROUP_WHITE, colorRgb } from "../src/tui/theme.js";
import { bandRow, columnRuleAnsi, fitKeyHints, hintPairs, hintRow, paintSpans, panelPalette, scrollMark, spanWidth, themePanel, DEFAULT_PANEL_PALETTE } from "../src/tui/panel-kit.js";
import { luminance } from "../src/tui/pet-landscape.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

test("the palette follows the theme: background, text and surfaces step from light to dark", () => {
  for (const spec of BUILTIN_THEMES) {
    const p = panelPalette(spec);
    assert.deepEqual(p.base, colorRgb(spec, spec.colors.background));
    assert.deepEqual(p.text, colorRgb(spec, spec.colors.text));
    const order = [p.base, p.card, p.header, p.chip, p.line].map(luminance);
    const rising = spec.mode === "dark";
    assert.ok(order.every((value, i) => i === 0 || (rising ? value >= order[i - 1]! : value <= order[i - 1]!)), `${spec.name}: surfaces step away from the background`);
  }
  assert.equal(panelPalette(GOBIDGROUP_WHITE).light, true);
});

test("themePanel ignores fake theme objects and falls back to the default palette", () => {
  assert.equal(themePanel(new Proxy({}, { get: () => (s: string) => s })), DEFAULT_PANEL_PALETTE);
  const dark = panelPalette(GOBIDGROUP_DARK);
  assert.equal(themePanel({ panel: dark }), dark);
});

test("rows always fill the requested width", () => {
  const p = panelPalette(GOBIDGROUP_DARK);
  for (const width of [8, 40, 120]) {
    assert.equal(terminalWidth(paintSpans([{ text: "日本語 testo lungo ".repeat(10) }], width, p.base, p.text)), width);
    assert.equal(terminalWidth(bandRow(p, width, "/titolo", "destra")), width);
    assert.equal(terminalWidth(hintRow(p, width, "↑↓ scegli · Invio apri · Esc chiudi", "3/9")), width);
  }
});

test("key hints become chips and drop from the end when space runs out", () => {
  assert.deepEqual(hintPairs("↑↓ scegli · Ctrl+G / Esc chiudi · PgUp/PgDn output"), [["↑↓", "scegli"], ["Ctrl+G / Esc", "chiudi"], ["PgUp/PgDn", "output"]]);
  const p = panelPalette(GOBIDGROUP_DARK), pairs = [["↑↓", "scegli"], ["Invio", "apri"], ["Esc", "chiudi"]] as const;
  assert.match(plainText(paintSpans(fitKeyHints(pairs, p, 80), 80, p.base, p.text)), /↑↓\s+scegli\s+Invio\s+apri\s+Esc\s+chiudi/);
  const narrow = fitKeyHints(pairs, p, 22);
  assert.ok(spanWidth(narrow) <= 22 && plainText(paintSpans(narrow, 22, p.base, p.text)).includes("scegli"));
  assert.deepEqual(fitKeyHints(pairs, p, 2), []);
});

test("the scroll mark shows a thumb only when the list overflows", () => {
  const p = panelPalette(GOBIDGROUP_DARK);
  assert.equal(scrollMark(0, 10, 0, 5, p).text, " ");
  const marks = Array.from({ length: 10 }, (_, row) => scrollMark(row, 10, 90, 100, p).text);
  assert.equal(marks.at(-1), "┃");
  assert.equal(marks[0], "│");
});

test("the chat/sidebar rule stays a soft step from the theme background, never the bright border", () => {
  for (const spec of BUILTIN_THEMES) {
    const p = panelPalette(spec);
    assert.equal(columnRuleAnsi(spec), `\x1b[38;2;${p.line.join(";")}m`);
    const gap = Math.abs(luminance(p.line) - luminance(p.base));
    const border = Math.abs(luminance(colorRgb(spec, spec.colors.border)) - luminance(p.base));
    assert.ok(gap > 0 && gap < border, `${spec.name}: rule closer to the background than the border token`);
  }
});
