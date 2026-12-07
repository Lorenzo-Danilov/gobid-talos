import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSelector } from "../src/tui/selector.js";
import { selectorMouseIndex } from "../src/tui/selector-mouse.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK, tokenAnsi } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
const options = ["Context window", "Automatic compaction", "Work profile", "Pinned information", "Compact now", "Technical details"]
  .map((label, value) => ({ label, detail: `Current setting ${value}`, value }));

test("context settings fill the viewport with a bold lime title aligned to the right", () => {
  for (const columns of [32, 80, 180]) for (const rows of [16, 24, 40]) {
    const lines = renderSelector({ title: "Context settings", hint: "Active 3.3k / 1.05M", options, index: 0,
      settingsList: true, columns, rows, pageSize: rows - 9, theme });
    assert.equal(lines.length, rows - 1);
    assert.ok(lines.every(line => terminalWidth(line) < columns));
    const heading = plainText(lines[0]!);
    assert.ok(heading.endsWith("Context settings"));
    assert.equal(terminalWidth(heading), columns - 1);
    assert.ok(lines[0]!.includes(tokenAnsi(GOBIDGROUP_DARK, "accent") + "\x1b[1mContext settings"));
    assert.match(plainText(lines[4]!), /Context/);
    assert.match(plainText(lines.at(-2)!), /Esc/);
  }
});

test("full-screen settings mouse hits match displayed option rows and reject the header and footer", () => {
  const frame = { rows: 24, renderedRows: 23, columns: 80, count: options.length, index: 0, pageSize: 15, headerRows: 4, x: 8 };
  assert.equal(selectorMouseIndex({ ...frame, y: 5 }), 0);
  assert.equal(selectorMouseIndex({ ...frame, y: 10 }), 5);
  for (const y of [1, 3, 4, 11, 22, 23, 24]) assert.equal(selectorMouseIndex({ ...frame, y }), null);
});
