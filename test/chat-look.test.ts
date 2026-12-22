import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import { buildContextBar } from "../src/tui/context-bar.js";
import { chatButtonPalette, errorFace, renderLinkButtons } from "../src/tui/link-button.js";
import { renderTable } from "../src/tui/markdown-table.js";
import { memoryCard } from "../src/tui/memory-card.js";
import { luminance } from "../src/tui/pet-landscape.js";
import type { Rgb } from "../src/tui/rgb.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { BUILTIN_THEMES, GOBIDGROUP_DARK, colorRgb } from "../src/tui/theme.js";
import { renderWaitingTip, waitingTip } from "../src/tui/waiting-tip.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const contrast = (a: Rgb, b: Rgb): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

test("tables rule off rows only when a cell wraps", () => {
  const rows = [["src/cli.js", "nuovo flag"], ["test/cli.test.js", "confronto"], ["a.ts", "b"]];
  assert.equal(renderTable(["File", "Modifica"], ["---", "---"], rows, 80, theme).length, 5);
  const wrapped = renderTable(["File", "Modifica"], ["---", "---"], [["a.ts", "parola ".repeat(12)], ["b.ts", "x"]], 40, theme).map(plainText);
  assert.equal(wrapped.filter(row => /^─/.test(row)).length, 1);
});

test("command errors are readable red text without a box on every built-in theme", () => {
  for (const spec of BUILTIN_THEMES) {
    const row = errorFace("Error: x", 8, chatButtonPalette(spec));
    assert.doesNotMatch(row, /\x1b\[48;/, spec.name);
    const ink = /\x1b\[38;2;(\d+);(\d+);(\d+)m/.exec(row)!.slice(1).map(Number) as unknown as Rgb;
    assert.ok(contrast(ink, colorRgb(spec, spec.colors.background)!) >= 4.5, spec.name);
  }
});

test("the tip uses the theme colors and its link has no box", () => {
  const rows = renderWaitingTip(waitingTip(12_000)!, 80, theme.muted, theme.accent);
  assert.doesNotMatch(rows.join(""), /240;119;169|85;170;255/);
  const rendered = renderLinkButtons(rows, undefined, chatButtonPalette(GOBIDGROUP_DARK));
  assert.equal(rendered.links.length, 1);
  assert.doesNotMatch(rendered.rows.join(""), /\x1b\[48;/);
});

test("the memory card holds the title in its band and has no blank rows", () => {
  const input = { name: "n", title: "Versione letta da package.json", description: "Mai a mano", type: "project", source: "utente", body: "uno\n\ndue\ntre [[rilascio]]" };
  const wide = memoryCard(input, 90, theme)!.preview.map(row => plainText(row).replace(/^ ▎/, "").trim());
  assert.equal(wide.length, 6);
  assert.ok(wide.every(Boolean));
  assert.match(wide[0]!, /Versione letta da package\.json/);
  const narrow = memoryCard(input, 44, theme)!.preview;
  assert.match(plainText(narrow[1]!), /Versione letta da package/);
  assert.ok(narrow.every(row => terminalWidth(row) < 44));
});

test("the context bar names the archive only when there is one", () => {
  for (const width of [30, 60, 119]) {
    assert.doesNotMatch(plainText(buildContextBar(5000, 1_000_000, [], width, theme)), /arc|· *$/);
    assert.match(plainText(buildContextBar(5000, 1_000_000, [{ at: 1, tokens: 9000 }], width, theme)), /arc/);
  }
});

test("the request is separated from the header when the terminal is tall enough", () => {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, headerLines: () => ["INTESTAZIONE"], onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void };
  let height = 40;
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => height; p.paint = rows => { p.paintedRows = rows; };
  input.write(renderUserMessage("ciao", theme, 80).replace(/^\n/, ""));
  const distance = () => { p.render(); const rows = p.paintedRows.map(plainText); return rows.findIndex(row => /› ciao/.test(row)) - rows.findIndex(row => /INTESTAZIONE/.test(row)); };
  assert.equal(distance(), 2);
  height = 20;
  assert.equal(distance(), 1);
  p.active = false;
});
