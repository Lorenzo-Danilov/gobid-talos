import { test } from "node:test";
import assert from "node:assert/strict";
import { exceedsTerminalWidth, terminalWidth } from "../src/tui/terminal-text.js";

const WIDE = "\u4e2d";
const COMBINING = "\u0301";

const ranges: readonly (readonly [number, number])[] = [[0x20, 0x7e], [0xa0, 0xff], [0x2026, 0x2026], [0x2212, 0x2212], [0x2500, 0x257f]];
const characters = ranges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, index) => String.fromCodePoint(from + index)));

test("characters measured by length are as wide as when measured one by one", () => {
  for (const character of characters) {
    const measured = terminalWidth(character + WIDE) - 2;
    assert.equal(terminalWidth(character), measured, "U+" + character.codePointAt(0)!.toString(16));
  }
});

test("neighbouring characters never merge into one cell", () => {
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const cells = characters.filter(character => character !== "\u00ad");
  const line = [...cells, ...[...cells].reverse()].join("");
  assert.equal([...graphemes.segment(line)].length, line.length);
  assert.equal(terminalWidth(line), line.length);
});

test("combining marks, soft hyphens and wide characters keep the full measure", () => {
  assert.equal(terminalWidth("│ e" + COMBINING), 3);
  assert.equal(terminalWidth("│ a\u00adb"), 4);
  assert.equal(terminalWidth("│ " + WIDE), 4);
  assert.equal(terminalWidth("\u00a9\ufe0f"), 2);
  assert.equal(terminalWidth("\x1b[32m│ perché\x1b[0m"), 8);
});

test("the width limit agrees with the measure", () => {
  for (const text of ["", "│ perché …", "─".repeat(12), "│ " + WIDE, "│ e" + COMBINING]) {
    const width = terminalWidth(text);
    for (let limit = 0; limit <= width + 1; limit++) assert.equal(exceedsTerminalWidth(text, limit), width > limit, `${JSON.stringify(text)} ${limit}`);
  }
});
