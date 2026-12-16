import { test } from "node:test";
import assert from "node:assert/strict";
import { terminalWidth, truncateCells } from "../src/tui/terminal-text.js";

function previousTruncate(value: string, max: number): string {
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, max);
  return `${value.slice(0, max - 1)}…`;
}

test("truncateCells matches the previous truncate on printable ASCII", () => {
  const samples = ["", "a", "abc", "hello world", "x".repeat(90), "git status --short && npm test"];
  for (const value of samples) {
    for (let max = 1; max <= 95; max++) assert.equal(truncateCells(value, max), previousTruncate(value, max), `${value} ${max}`);
  }
});

test("truncateCells never exceeds the terminal cells with wide characters", () => {
  for (const value of ["日本語のテキストを切る", "deploy \u{1F680}\u{1F680}\u{1F680} ok", "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} famiglia", "città è è è"]) {
    for (let max = 1; max <= 24; max++) {
      const shown = truncateCells(value, max);
      assert.ok(terminalWidth(shown) <= max, `${value} ${max}: ${shown}`);
      if (terminalWidth(value) <= max) assert.equal(shown, value);
      else if (max > 1) assert.ok(shown.endsWith("…"));
    }
  }
  assert.equal(truncateCells("abc", 0), "");
  assert.equal(truncateCells("abc", -3), "");
});

test("truncateCells keeps colour sequences out of the width", () => {
  const coloured = "\x1b[31m" + "rosso".repeat(4) + "\x1b[0m";
  assert.equal(truncateCells(coloured, 30), coloured);
  const shown = truncateCells(coloured, 6);
  assert.equal(terminalWidth(shown), 6);
  assert.ok(shown.startsWith("\x1b[31mrosso…"));
});
