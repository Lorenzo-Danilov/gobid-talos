import { test } from "node:test";
import assert from "node:assert/strict";
import { skySidebarRows, skySidebarTheme } from "../src/tui/sky-sidebar.js";
import { DEFAULT_PALETTE, landscapePalette, panelPixels, PET_INK } from "../src/tui/pet-landscape.js";
import { sessionSidebarRows, WELCOME_BRAND_NAME, type SessionSidebarData } from "../src/tui/session-sidebar.js";
import { TALOS_WORDMARK } from "../src/tui/talos-wordmark.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { hyperlink, plainText, terminalWidth } from "../src/tui/terminal-text.js";

const base = Object.fromEntries(["bold", "silver", "muted", "dark", "accent", "green", "red", "yellow", "dim", "selected"]
  .map(key => [key, key === "bold" ? (s: string) => `\x1b[1m${s}\x1b[22m` : (s: string) => `\x1b[37m${s}\x1b[39m`])) as unknown as TuiTheme;
const data: SessionSidebarData = {
  title: "Sessione con un titolo", mcp: [{ name: "github", state: "connected" }],
  groups: [{ title: "Lista", tasks: [{ id: "T01", title: "Primo passo", status: "running" }, { id: "T02", title: "Secondo passo", status: "pending" }] }],
  brand: { project: "progetto" }, location: "~/progetto",
} as unknown as SessionSidebarData;

test("the column keeps its text and fills every cell with the landscape", () => {
  const width = 45, rows = sessionSidebarRows(data, width - 3, skySidebarTheme(base), { height: 34 }).map(row => " " + row);
  const sky = skySidebarRows(rows, width);
  assert.equal(sky.length, rows.length);
  assert.ok(sky.every(row => terminalWidth(row) === width));
  assert.ok(sky.some(row => plainText(row).includes("Sessione con un titolo")));
  assert.ok(sky.some(row => plainText(row).includes("Primo passo")));
  assert.ok(sky.every(row => !row.includes("\x1b[39m") && !row.includes("\x1b[37m")), "no default or theme foreground survives");
  assert.ok(sky.every(row => row.includes("\x1b[48;2;")), "every row has a painted background");
});

test("the landscape does not move with time", () => {
  const rows = sessionSidebarRows(data, 42, skySidebarTheme(base), { height: 30 });
  assert.deepEqual(skySidebarRows(rows, 44), skySidebarRows(rows, 44));
});

test("the panel has no animals and shows the start screen clouds in the sky", () => {
  const pixels = panelPixels(44, 80);
  const ink = (row: readonly (readonly number[])[]) => row.filter(c => c[0] === PET_INK[0] && c[1] === PET_INK[1] && c[2] === PET_INK[2]).length;
  const ground = pixels.length - 1;
  for (let y = ground - 9; y < ground - 3; y++) assert.ok(ink(pixels[y]!) <= 6, `row ${y} has only pines, no wolf or robot`);
  for (let y = 0; y < ground - 14; y++) assert.equal(ink(pixels[y]!), 0, `row ${y}: no dark icon or bird in the sky`);
  const cloud = pixels.flat().filter(c => c.join() === DEFAULT_PALETTE.cloud.join()).length;
  assert.ok(cloud >= 2 * 46, `at least two clouds (${cloud} cloud pixels)`);
  const text = panelPixels(44, 80, () => false);
  const busy = panelPixels(44, 80, (_x, y) => y !== 30);
  assert.ok(busy.slice(28, 33).every((row, i) => row.every((c, x) => c.join() === text[28 + i]![x]!.join())), "no cloud is cut by a text row");
});

test("the palette follows the theme accent and keeps the text contrast", () => {
  assert.equal(landscapePalette(null), DEFAULT_PALETTE);
  assert.equal(landscapePalette([211, 230, 93]), DEFAULT_PALETTE, "lime theme keeps the start screen colours");
  assert.equal(landscapePalette([77, 100, 27]), DEFAULT_PALETTE, "dark lime of the light theme too");
  const blue = landscapePalette([166, 198, 255]);
  assert.ok(blue.skyTop[2] > blue.skyTop[0] && blue.skyTop[2] > blue.skyTop[1], `blue sky: ${blue.skyTop}`);
  const lum = (c: readonly number[]) => c.map(v => { const u = v / 255; return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4; })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
  for (const accent of [[166, 198, 255], [121, 212, 210], [199, 176, 237], [223, 178, 142], [224, 177, 199], [128, 128, 128]] as const) {
    const p = landscapePalette(accent);
    for (const key of Object.keys(DEFAULT_PALETTE) as (keyof typeof DEFAULT_PALETTE)[])
      assert.ok(Math.abs(lum(p[key]) - lum(DEFAULT_PALETTE[key])) < 0.02, `${accent} ${key}: same brightness`);
  }
  const sky = panelPixels(44, 60, undefined, blue);
  assert.deepEqual(sky[0]![0], blue.skyTop);
  const theme = skySidebarTheme(base, blue);
  assert.ok(theme.muted("x").includes(`38;2;${blue.muted.join(";")}`));
});

test("welcome brand: centred wordmark and DANILOV TALOS, as on the start screen", () => {
  const plain = sessionSidebarRows(data, 42, skySidebarTheme(base), { height: 30, brand: "welcome" }).map(row => plainText(row));
  const mark = plain.findIndex(row => row.trim() === TALOS_WORDMARK[1]!.trim());
  assert.ok(mark >= 0);
  const name = plain.find(row => row.includes(WELCOME_BRAND_NAME))!;
  const left = name.indexOf(WELCOME_BRAND_NAME), right = name.trimEnd().length;
  assert.ok(Math.abs(left - (42 - right)) <= 3, JSON.stringify(name));
  assert.ok(plain[mark]!.indexOf(TALOS_WORDMARK[1]!.trim()) > 4, "wordmark is centred");
  assert.ok(plain.some(row => row.includes("progetto")));
  const classic = sessionSidebarRows(data, 42, skySidebarTheme(base), { height: 30 }).map(row => plainText(row));
  assert.ok(!classic.some(row => row.includes(WELCOME_BRAND_NAME)), "classic column unchanged");
});

test("links, wide text and overlong rows stay inside the width", () => {
  const rows = [hyperlink("talos-tasks:open", "titolo"), "漢字漢字漢字漢字漢字漢字", "x".repeat(80), "", "\x1b[1mgrassetto\x1b[0m fine"];
  const sky = skySidebarRows(rows, 20);
  assert.ok(sky[0]!.includes("\x1b]8;;talos-tasks:open\x1b\\"));
  assert.ok(sky.every(row => terminalWidth(row) === 20), sky.map(row => terminalWidth(row)).join(","));
  assert.deepEqual(skySidebarRows([], 20), []);
  assert.equal(skySidebarRows(["a"], 1).length, 1);
});

test("with bleed the bottom input draws the sky column right after the rule and within the terminal", () => {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    taskSidebar: (w, h) => skySidebarRows(sessionSidebarRows(data, w, skySidebarTheme(base), { height: h }).map(row => " " + row), w + 2),
    taskSidebarBleed: () => true, onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.cols = () => 170; p.rows = () => 36; p.paint = rows => { p.paintedRows = rows; };
  input.write("ciao\n");
  const rule = "\x1b[90m│\x1b[0m";
  const column = p.paintedRows.filter(row => row.includes(rule)).map(row => row.split(rule)[1] ?? "");
  assert.ok(column.length > 10);
  assert.ok(column.every(row => /^\x1b\[0m\x1b\[(38|48);2;/.test(row)), "no blank gap after the rule");
  assert.ok(column.every(row => terminalWidth(row) === Math.min(48, Math.floor(170 * .28)) - 1));
  assert.ok(column.some(row => plainText(row).includes("Sessione con un titolo")));
  assert.ok(p.paintedRows.every(row => terminalWidth(row) <= 169));
});

test("a redraw with the same text, width and colours reuses the painted column", () => {
  const rows = ["uno", "", "due tre"];
  const first = skySidebarRows(rows, 24);
  assert.equal(skySidebarRows([...rows], 24), first, "same input: cached rows");
  assert.ok(Object.isFrozen(first));
  const changed = skySidebarRows(["uno", "", "due quattro"], 24);
  assert.notEqual(changed, first);
  assert.ok(plainText(changed[2]!).includes("quattro"));
  assert.notEqual(skySidebarRows(rows, 25), changed, "new width: painted again");
  const blue = landscapePalette([40, 90, 220]);
  assert.notDeepEqual(skySidebarRows(rows, 24, blue), skySidebarRows(rows, 24), "new theme: painted again");
});
