import { test } from "node:test";
import assert from "node:assert/strict";
import { skySidebarRows, skySidebarTheme } from "../src/tui/sky-sidebar.js";
import { panelPixels, PET_INK } from "../src/tui/pet-landscape.js";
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

test("the panel has no animals on the ground and shows scattered icons in the sky", () => {
  const pixels = panelPixels(44, 80);
  const ink = (row: readonly (readonly number[])[]) => row.filter(c => c[0] === PET_INK[0] && c[1] === PET_INK[1] && c[2] === PET_INK[2]).length;
  const ground = pixels.length - 1;
  for (let y = ground - 9; y < ground - 3; y++) assert.ok(ink(pixels[y]!) <= 6, `row ${y} has only pines, no wolf or robot`);
  const text = panelPixels(44, 80, () => false);
  const drawn = pixels.slice(0, 60).flatMap((row, y) => row.filter((c, x) => c.join() !== text[y]![x]!.join())).length;
  assert.ok(drawn > 40, "icons are drawn in the sky");
  const busy = panelPixels(44, 80, (_x, y) => y !== 30);
  assert.ok(busy.slice(28, 33).every((row, i) => row.every((c, x) => c.join() === text[28 + i]![x]!.join())), "no icon touches a text row");
});

test("welcome brand: centred wordmark and GOBIDGROUP TALOS, as on the start screen", () => {
  const plain = sessionSidebarRows(data, 42, skySidebarTheme(base), { height: 30, brand: "welcome" }).map(row => plainText(row));
  const mark = plain.findIndex(row => row.trim() === TALOS_WORDMARK[1]!.trim());
  assert.ok(mark >= 0);
  const name = plain.find(row => row.includes(WELCOME_BRAND_NAME))!;
  const left = name.indexOf("G"), right = name.trimEnd().length;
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
