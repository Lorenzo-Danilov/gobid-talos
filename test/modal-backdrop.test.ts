import { test } from "node:test";
import assert from "node:assert/strict";
import { overlayRow, plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { dimBackdropRows } from "../src/tui/modal-backdrop.js";
import { CompactionModalScreen } from "../src/tui/compaction-modal.js";
import type { ContextSettingsSummary } from "../src/tui/context-commands.js";

const surface = "\x1b[48;2;20;30;40m\x1b[38;2;230;230;230m";
const sky = "\x1b[38;2;200;220;90m\x1b[48;2;120;160;40m▀▀▀▀\x1b[0m";
const chatRow = (text: string) => surface + text + " ".repeat(Math.max(0, 106 - text.length)) + "\x1b[0m" + surface + "│ " + sky + "\x1b[0m";
const summary = { window: 1_000_000, windowOverride: false, usable: 872_000, enabled: true, requested: 0,
  autoCompactAt: 400_000, checkpointAt: 300_000, clamped: false } as ContextSettingsSummary;

test("the backdrop fades every colour towards the theme background instead of dropping it", () => {
  const [row] = dimBackdropRows([chatRow("ciao")], "\x1b[38;2;90;90;90m");
  assert.equal(plainText(row!), plainText(chatRow("ciao")));
  assert.ok(!row!.includes("48;2;120;160;40m"), "the sky is not shown at full strength");
  const faded = [...row!.matchAll(/48;2;(\d+);(\d+);(\d+)m/g)].map(match => match.slice(1).map(Number));
  assert.ok(faded.some(([r, g, b]) => g! > 40 && g! < 160 && r! < 120 && b! < 60), `the sky stays visible, faded: ${JSON.stringify(faded)}`);
  assert.ok(faded.every(([r, g, b]) => r! + g! + b! > 0), "nothing turns black");
});

test("default foreground text takes the modal backdrop ink and the cursor moves are dropped", () => {
  const [row] = dimBackdropRows(["\x1b]8;;https://gobidgroup.com\x1b\\link\x1b]8;;\x1b\\\x1b[40Gtesto"], "\x1b[38;2;90;91;92m");
  assert.equal(plainText(row!), "linktesto");
  assert.ok(row!.includes("38;2;90;91;92m"));
});

test("rows crossed by the modal keep the chat on the left and the side column on the right", () => {
  const backdrop = "chat a sinistra" + " ".repeat(45) + "│ colonna";
  const row = plainText(overlayRow(backdrop, 10, "[" + "x".repeat(38) + "]", 40, 80, ""));
  assert.equal(row, "chat a sin" + "[" + "x".repeat(38) + "]" + " ".repeat(10) + "│ colonna");
  assert.equal(terminalWidth(plainText(overlayRow("漢字漢字漢字", 3, "##", 2, 20, ""))), 12);
});

test("the right side of a crossed row keeps the colours it had before the box", () => {
  const backdrop = "\x1b[0m\x1b[38;2;1;2;3m" + "a".repeat(30) + "\x1b[0m\x1b[48;2;9;9;9m" + "b".repeat(10);
  const row = overlayRow(backdrop, 5, "BOX", 3, 40, "");
  assert.equal(plainText(row), "aaaaaBOX" + "a".repeat(22) + "b".repeat(10).slice(0, 9));
  const after = row.slice(row.indexOf("BOX") + 3);
  assert.ok(after.includes("38;2;1;2;3m") && after.includes("48;2;9;9;9m"));
});

test("the compaction modal over the sky column keeps the column, faded, on every row", () => {
  const screen = new CompactionModalScreen({ summary: () => summary, run: () => {},
    backdrop: Array.from({ length: 40 }, (_, i) => chatRow("riga " + i) + " ".repeat(30)) });
  const rows = screen.render(140, 40);
  assert.ok(rows.every(row => plainText(row).charAt(106) === "│"), "the column border is never cut");
  assert.ok(rows.every(row => plainText(row).includes("▀▀▀▀")), "the sky is still drawn behind the modal");
  assert.ok(rows.some(row => plainText(row).includes("riga 20") === false && plainText(row).includes("Compa")));
});
