import { test } from "node:test";
import assert from "node:assert/strict";
import type { TalosUiConfig } from "../src/core/config.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { horizontalWheel } from "../src/tui/horizontal-scroll.js";
import { renderMarkdown } from "../src/tui/markdown.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { WIDE_BLOCK_HREF, WideBlockScreen, wideBlockText } from "../src/tui/wide-block.js";

const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
const wideLink = (rows: readonly string[]) => new RegExp(WIDE_BLOCK_HREF + "[0-9a-f]+").exec(rows.join("\n"))?.[0];
const long = "const valore = " + "x".repeat(90) + ";";

test("only blocks wider than the chat offer the unwrapped view", () => {
  const wide = renderMarkdown("```ts\n" + long + "\n```", { width: 60, theme, copyButtons: true });
  assert.equal(wideBlockText(wideLink(wide)!), long);
  for (const row of wide) assert.ok(terminalWidth(row) <= 60);
  assert.equal(wideLink(renderMarkdown("```ts\nconst a = 1;\n```", { width: 60, theme, copyButtons: true })), undefined);
  assert.equal(wideLink(renderMarkdown("```ts\n" + long + "\n```", { width: 60, theme })), undefined);
});

test("a wide table is kept whole and a growing one replaces its earlier version", () => {
  const table = (rows: number) => "| nome | descrizione |\n| --- | --- |\n" + Array.from({ length: rows }, (_, i) => `| r${i} | ${"parola ".repeat(14)}fine${i} |`).join("\n");
  const first = wideLink(renderMarkdown(table(1), { width: 60, theme, copyButtons: true }))!, grown = wideLink(renderMarkdown(table(3), { width: 60, theme, copyButtons: true }))!;
  assert.equal(first, grown);
  const text = wideBlockText(grown)!;
  assert.equal(text.split("\n").length, 5); assert.match(text, /fine2$/);
  assert.equal(wideLink(renderMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |", { width: 60, theme, copyButtons: true })), undefined);
});

test("the wide view moves sideways without wrapping and copies the original", () => {
  const copied: string[] = [], screen = new WideBlockScreen("inizio" + " ".repeat(80) + "FINE\nseconda", { copy: text => { copied.push(text); } });
  const view = () => screen.render(50, 8).map(plainText);
  assert.equal(view().filter(row => /inizio|seconda/.test(row)).length, 2);
  for (let i = 0; i < 12; i++) screen.scrollHorizontal(1);
  assert.match(view().join("\n"), /FINE/); assert.doesNotMatch(view().join("\n"), /inizio/);
  for (const row of screen.render(50, 8)) assert.ok(terminalWidth(row) < 50);
  screen.key("", { name: "home" }); assert.match(view().join("\n"), /inizio/);
  assert.equal(screen.key("c", {}), "close"); assert.equal(copied.length, 1);
});

test("side wheels are told apart from the vertical one", () => {
  assert.deepEqual([64, 65, 66, 67, 68, 69, 0].map(horizontalWheel), [0, 0, -1, 1, -1, 1, 0]);
});

test("a click opens the block, the side wheel moves it and never scrolls the chat", async () => {
  const original = process.stdout.write;
  process.stdout.write = (() => true) as typeof process.stdout.write;
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {}, copySelection: async () => true });
  const p = ui as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; screen: unknown; scrollOffset: number; linkButtons: readonly { row: number; start: number; href: string }[]; cols(): number; rows(): number; feed(s: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 20;
  const settle = () => new Promise(resolve => setTimeout(resolve, 40));
  try {
    ui.write(Array.from({ length: 40 }, (_, i) => "riga " + i).join("\n") + "\n" + renderMarkdown("```ts\n" + long + "FINE\n```", { width: 70, theme, copyButtons: true }).join("\n") + "\n");
    ui.refresh(); await settle();
    p.feed("\x1b[<66;5;5M"); p.feed("\x1b[<67;5;5M"); assert.equal(p.scrollOffset, 0);
    const button = p.linkButtons.find(link => link.href.startsWith(WIDE_BLOCK_HREF))!;
    p.feed(`\x1b[<0;${button.start};${button.row}M`); await settle();
    assert.ok(p.screen instanceof WideBlockScreen);
    assert.doesNotMatch(p.paintedRows.map(plainText).join("\n"), /FINE/);
    for (let i = 0; i < 6; i++) p.feed("\x1b[<67;5;5M");
    await settle();
    assert.match(p.paintedRows.map(plainText).join("\n"), /FINE/);
    p.feed("q"); assert.equal(p.screen, null);
  } finally { p.active = false; process.stdout.write = original; }
});

test("the unwrapped view shows invisible characters and copies the original text", () => {
  const source = "a" + String.fromCodePoint(0x202e) + "b", copied: string[] = [];
  const screen = new WideBlockScreen(source, { copy: text => { copied.push(text); } });
  assert.match(screen.render(60, 5).map(plainText).join("\n"), /a<U\+202E>b/);
  screen.key("c", {});
  assert.deepEqual(copied, [source]);
});
