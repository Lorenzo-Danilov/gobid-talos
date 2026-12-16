import { test } from "node:test";
import assert from "node:assert/strict";
import { PET_STRIP_ROWS, petPixels, petPositions, renderPetStrip, renderSkyScene, starGlow, textBands } from "../src/tui/pet-landscape.js";
import { skyWelcome } from "../src/tui/sky-welcome.js";
import { TALOS_WORDMARK } from "../src/tui/talos-wordmark.js";
import { sessionSidebarRows, type SessionSidebarData } from "../src/tui/session-sidebar.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const INK = "19,20,18";
const key = (rgb: readonly number[]) => rgb.join(",");
const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("the strip is five half-block rows on a lime landscape with dark ground", () => {
  for (const width of [40, 117, 300]) {
    const rows = renderPetStrip(width, 0);
    assert.equal(rows.length, PET_STRIP_ROWS);
    assert.ok(rows.every(row => terminalWidth(row) === width), `${width} columns`);
    assert.ok(rows.every(row => /^[▀ ]*$/.test(plainText(row))));
  }
  const pixels = petPixels(60, -1000);
  assert.ok(pixels.at(-1)!.every(cell => key(cell) === INK), "the ground is ink");
  assert.equal(key(pixels[0]![0]!), "216,255,47", "the sky starts lime");
});

test("the wolf walks one column per tick with the robot behind it, alternating two leg poses", () => {
  const start = petPositions(80, 20), next = petPositions(80, 21);
  assert.equal(next.wolf - start.wolf, 1);
  assert.ok(start.robot < start.wolf, "the robot follows the wolf");
  assert.notEqual(petPositions(80, 0).pose, petPositions(80, 3).pose);
  assert.equal(petPositions(80, 0).wolf, petPositions(80, 80 + 14 + 6 + 5).wolf, "the walk loops");
  const pixels = petPixels(80, 30), wolf = petPositions(80, 30).wolf;
  assert.equal(key(pixels[3]![wolf + 12]!), "216,255,47", "the wolf has its lime eye");
  assert.equal(key(pixels[6]![wolf + 3]!), INK, "the body sits on its legs");
  assert.notDeepEqual(renderPetStrip(80, 30), renderPetStrip(80, 31));
});

const sidebarData: SessionSidebarData = { title: "Sessione con un titolo", context: { tokens: 100, percent: 1, archived: 4000 }, cost: 1.5,
  mcp: [{ name: "github", state: "connected" }], groups: [], location: "~/progetto:develop",
  brand: { project: "progetto", permissions: "normal" } };

test("without the sky the side column stays static: no landscape pixels, no pets, no animation timer", () => {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    taskSidebar: (w, h) => sessionSidebarRows(sidebarData, w, theme, { height: h }), onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; petTimer?: unknown; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.cols = () => 170; p.rows = () => 36; p.paint = rows => { p.paintedRows = rows; };
  input.write("ciao\n");
  const column = p.paintedRows.map(row => plainText(row).split("│")[1] ?? "");
  assert.ok(column.some(row => row.includes("Sessione con un titolo")), "the column is shown");
  assert.ok(p.paintedRows.every(row => !/48;2;\d+;\d+;\d+m[\u2580 ]/.test(row.split("│")[1] ?? "")), "no painted landscape or pet pixels in the column");
  assert.equal(p.petTimer, undefined, "nothing animates the column");
});

test("a new chat shows the lime sky with stars, clouds and the walking landscape, with the talos wordmark on top", () => {
  const rows = skyWelcome(100, 30, 40);
  assert.equal(rows.length, 30);
  assert.ok(rows.every(row => terminalWidth(row) === 99));
  const text = rows.map(plainText);
  const title = text.findIndex(row => row.includes("GOBIDGROUP TALOS"));
  assert.ok(title > TALOS_WORDMARK.length && title < 30 - PET_STRIP_ROWS, "the brand floats in the sky");
  const mark = text.slice(title - TALOS_WORDMARK.length - 1, title - 1);
  const left = [...mark[1]!].findIndex((char, x) => char === "▀" && [...TALOS_WORDMARK[1]!].every((wanted, dx) => wanted === " " || [...mark[1]!][x + dx] === wanted));
  assert.ok(left >= 0 && TALOS_WORDMARK.every((line, y) => [...line].every((wanted, dx) => wanted === " " || [...mark[y]!][left + dx] === wanted)), "the wordmark is drawn above the brand");
  assert.ok(text.some(row => row.includes("GOBIDGROUP TALOS")) && text.some(row => row.includes("/model")));
  const sky = petPixels(99, 40, 60);
  const decorated = sky.slice(0, 40).some(row => row.some(cell => key(cell) === INK || key(cell) === "238,247,180"));
  assert.ok(decorated, "clouds or the bird appear in the sky");
  const glows = Array.from({ length: 64 }, (_, tick) => starGlow(tick, 0));
  assert.ok(Math.max(...glows) <= 0.5 && Math.min(...glows) >= 0.08, "stars stay soft");
  assert.ok(glows.every((glow, i) => i === 0 || Math.abs(glow - glows[i - 1]!) < 0.03), "stars fade slowly instead of popping");
  const overlay = skyWelcome(100, 30, 40).map(plainText);
  const free = textBands(overlay.map(row => row.replace(/\u00a0/g, "x")), 99);
  const scene = petPixels(99, 40, 60, free), bare = petPixels(99, -9000, 60, () => false);
  for (let y = 0; y < 60; y++) for (let x = 0; x < 99; x++)
    if (!free(x, y)) assert.equal(key(scene[y]![x]!), key(bare[y]![x]!), "the sky stays calm behind the welcome text");
  assert.notDeepEqual(skyWelcome(100, 30, 40), skyWelcome(100, 30, 41), "the scene moves");
  assert.deepEqual(skyWelcome(30, 30, 0), [], "too narrow: the plain welcome is used");
  assert.equal(renderSkyScene(50, 12, 0).length, 12);
});
