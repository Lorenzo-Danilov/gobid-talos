import { test } from "node:test";
import assert from "node:assert/strict";
import { backdropText, overlayRow, plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { CompactionModalScreen } from "../src/tui/compaction-modal.js";
import type { ContextSettingsSummary } from "../src/tui/context-commands.js";

const sky = "\x1b[38;2;200;220;90m\x1b[48;2;20;30;40m▀▀▀▀▄▄█▌▐░▒▓\x1b[0m";

test("the modal backdrop drops the block pixels of the sky column and keeps the text", () => {
  assert.equal(backdropText("chat " + sky + " gobid-talos"), "chat " + " ".repeat(12) + " gobid-talos");
});

test("the compaction modal over the sky column shows no stripes in the backdrop", () => {
  const summary = { window: 1_000_000, windowOverride: false, usable: 872_000, enabled: true, requested: 0,
    autoCompactAt: 400_000, checkpointAt: 300_000, clamped: false } as ContextSettingsSummary;
  const screen = new CompactionModalScreen({ summary: () => summary, run: () => {},
    backdrop: Array.from({ length: 40 }, () => "testo della chat " + sky) });
  const rows = screen.render(90, 40).map(row => plainText(row));
  assert.equal(rows.some(row => /[\u2580-\u259f]/.test(row)), false);
  assert.equal(rows.some(row => row.includes("testo della chat")), true);
});

test("rows crossed by the modal keep the chat on the left and the side column on the right", () => {
  const backdrop = "chat a sinistra" + " ".repeat(45) + "│ colonna";
  const row = plainText(overlayRow(backdrop, 10, "[" + "x".repeat(38) + "]", 40, 80, ""));
  assert.equal(row, "chat a sin" + "[" + "x".repeat(38) + "]" + " ".repeat(10) + "│ colonna");
  assert.equal(terminalWidth(plainText(overlayRow("漢字漢字漢字", 3, "##", 2, 20, ""))), 12);
});

test("the compaction modal keeps the side column border on every row", () => {
  const summary = { window: 1_000_000, windowOverride: false, usable: 872_000, enabled: true, requested: 0,
    autoCompactAt: 400_000, checkpointAt: 300_000, clamped: false } as ContextSettingsSummary;
  const screen = new CompactionModalScreen({ summary: () => summary, run: () => {},
    backdrop: Array.from({ length: 40 }, () => "chat" + " ".repeat(106) + "│ " + sky) });
  const rows = screen.render(140, 40).map(row => plainText(row));
  assert.equal(rows.every(row => row.startsWith("chat") || row.includes("│")), true);
  assert.equal(rows.every(row => row.charAt(110) === "│"), true);
});
