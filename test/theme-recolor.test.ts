import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { ConversationColors } from "../src/tui/conversation-colors.js";
import { renderMarkdown } from "../src/tui/markdown.js";
import type { Rgb } from "../src/tui/rgb.js";
import { plainText } from "../src/tui/terminal-text.js";
import { BUILTIN_THEMES, findTheme, type ThemeSpec } from "../src/tui/theme.js";
import { themeColors } from "../src/tui/theme-landscape.js";
import { contrastRatio, followTheme, themeRecolor } from "../src/tui/theme-recolor.js";

const white = findTheme(BUILTIN_THEMES, "gobidgroup-white")!, dark = findTheme(BUILTIN_THEMES, "gobidgroup-dark")!;
const paint = (spec: ThemeSpec) => makeTheme(DEFAULT_UI, spec);
const MESSAGE = ["## Problemi corretti", "", "- **Falso:** vedeva `llama3.1` come modello in [guida](https://gobidgroup.com)", "", "> nota", "", "```ts", "const a = \"b\"; // c", "```", "", "| a | b |", "|---|---|", "| 1 | `x` |"].join("\n");

function weakest(text: string, spec: ThemeSpec): number {
  const { background, text: ink } = themeColors(spec);
  let fg: Rgb = ink, bg: Rgb = background, worst = Infinity;
  for (const part of text.split(/(\x1b\[[\d;]*m)/)) {
    const code = /^\x1b\[([\d;]*)m$/.exec(part)?.[1];
    if (code === undefined) { if (/[\p{L}\p{N}]/u.test(part)) worst = Math.min(worst, contrastRatio(fg, bg)); continue; }
    const rgb = code.split(";").slice(2).map(Number) as unknown as Rgb;
    if (code === "0" || code === "") { fg = ink; bg = background; }
    else if (code === "39") fg = ink;
    else if (code === "49") bg = background;
    else if (code.startsWith("38;2;")) fg = rgb;
    else if (code.startsWith("48;2;")) bg = rgb;
  }
  return worst;
}

test("inline code written on White becomes the Dark one, with no white box left", () => {
  const recolor = themeRecolor(white, dark);
  const before = paint(white).chat!.inlineCode("llama3.1"), after = paint(dark).chat!.inlineCode("llama3.1");
  assert.notEqual(before, after);
  assert.equal(recolor(before), after);
  assert.equal(recolor("plain text"), "plain text");
});

test("a whole message stays readable after switching between any two themes", () => {
  for (const from of BUILTIN_THEMES) for (const to of BUILTIN_THEMES) {
    if (from === to) continue;
    const source = renderMarkdown(MESSAGE, { width: 80, theme: paint(from) }).join("\n");
    const native = renderMarkdown(MESSAGE, { width: 80, theme: paint(to) }).join("\n");
    const changed = themeRecolor(from, to)(source);
    assert.equal(plainText(changed), plainText(source));
    const floor = Math.min(3, weakest(native, to) - 0.05);
    assert.ok(weakest(changed, to) >= floor, `${from.name} -> ${to.name}: ${weakest(changed, to)} < ${floor}`);
  }
});

test("cards still recognise their own line and later updates get the current colours", () => {
  const colors = new ConversationColors(), header = paint(white).chat!.inlineCode("npm test"), lines = [header, "plain"], ids = [7, 8];
  assert.equal(colors.change(white), undefined);
  const recolor = colors.change(dark)!;
  colors.repaint(lines, ids, white, recolor);
  const expected = paint(dark).chat!.inlineCode("npm test");
  assert.equal(lines[0], expected);
  assert.equal(colors.original(7), header);
  assert.equal(colors.original(8), undefined);
  assert.equal(colors.rewrite(7, header + paint(dark).green("ok")), expected + paint(dark).green("ok"));
  assert.equal(colors.rewrite(8, header), header);
  assert.equal(colors.change(dark), undefined);
});

test("a running answer follows the theme chosen while it is being written", () => {
  let current = paint(white);
  const live = followTheme(() => current);
  assert.equal(live.chat!.inlineCode("x"), paint(white).chat!.inlineCode("x"));
  current = paint(dark);
  assert.equal(live.chat!.inlineCode("x"), current.chat!.inlineCode("x"));
  assert.deepEqual(Object.keys(live), Object.keys(current));
});
