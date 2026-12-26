import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { GOBIDGROUP_DARK, GOBIDGROUP_LIGHT, tokenAnsi } from "../src/tui/theme.js";
import { renderModelPicker } from "../src/tui/model-picker.js";
import { renderDiffParts } from "../src/tui/diff.js";
import { commandPreview, commandOutput } from "../src/tui/command-transcript.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { selectorMouseIndex } from "../src/tui/selector-mouse.js";

test("model picker mouse ignores the search header and hits full-width rows", () => {
  const view = { rows: 24, columns: 138, renderedRows: 23, count: 40, index: 39, pageSize: 11, headerRows: 4, x: 130 };
  assert.equal(selectorMouseIndex({ ...view, y: 4 }), null);
  assert.equal(selectorMouseIndex({ ...view, y: 5 }), 29);
  assert.equal(selectorMouseIndex({ ...view, y: 15 }), 39);
  assert.equal(selectorMouseIndex({ ...view, y: 16 }), null);
});

for (const spec of [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT]) {
  const theme = makeTheme({} as TalosUiConfig, spec);
  test(`${spec.name}: prompt uses a compact chevron and preserves Unicode wrapping`, () => {
    assert.equal(plainText(renderUserMessage("/model", theme, 120)).trimEnd(), "\n › /model");
    for (const width of [16, 32, 80]) {
      const rows = renderUserMessage("Un prompt 日本語 ".repeat(12), theme, width).split("\n");
      assert.ok(rows.every(row => terminalWidth(row) < width));
    }
  });
  test(`${spec.name}: model prices distinguish missing from free and fit the viewport`, () => {
    const option = { value: "example", label: "Example model", group: "Provider", detail: "OAuth",
      modelInfo: { context: 200_000, reasoning: true, cost: { input: 0, output: 5 } } };
    for (const columns of [20, 48, 80, 140]) {
      const lines = renderModelPicker({ title: "Models", options: [option], index: 0, pageSize: 11,
        columns, rows: 24, theme });
      assert.equal(lines.length, 23);
      assert.ok(lines.every(line => terminalWidth(line) < columns));
      if (columns >= 48) {
        const text = plainText(lines.join("\n"));
        if (columns >= 112) assert.match(text, /Input\s+\$0 \/ 1M[\s\S]*(Cached input|Input cache)\s+—[\s\S]*Output\s+\$5 \/ 1M/);
        else assert.match(text, /\$0 \/ 1M\s+—\s+\$5 \/ 1M/);
        assert.match(text, /API/);
      }
    }
  });
  test(`${spec.name}: changed rows have old and new line numbers and an unboxed header`, () => {
    const diff = renderDiffParts("a\nb\nc", "a\nc", theme, { path: "test.ts", columns: 80 })!;
    assert.match(plainText(diff.body), /^ {4}2 - b/m);
    assert.match(plainText(diff.body), /^ {4}2 {3}c/m);
    assert.doesNotMatch(plainText(diff.body), /│/);
    assert.match(plainText(diff.header), /● .*test.ts/);
    const verb = /\x1b\[24m(\x1b\[48;[0-9;]+m)(\x1b\[38;[0-9;]+m)\[ modificato \]\x1b\[0m/.exec(diff.header);
    assert.ok(verb, "diff verb drawn as a button");
    assert.equal(verb[1], tokenAnsi(spec, "success", true));
    assert.equal(verb[2], tokenAnsi(spec, "background"));
    assert.doesNotMatch(diff.header.replace(verb[0], ""), /\x1b\[48;/);
  });
  test(`${spec.name}: command header combines state and source above its output`, () => {
    const preview = commandPreview("npm test", theme, 80, "ok");
    assert.match(plainText(preview.lines[0]!), /npm test/);
    assert.equal(preview.lines.length, 1);
    assert.equal(plainText(commandOutput("real output", theme, 80).join("\n")), " └ real output");
  });
}
