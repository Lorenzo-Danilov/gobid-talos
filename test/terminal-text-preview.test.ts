import { test } from "node:test";
import assert from "node:assert/strict";
import { exceedsTerminalWidth, fitLine, plainText, terminalWidth, wrapText, wrappedLineCount } from "../src/tui/terminal-text.js";

test("bounded wrapping retains the visible prefix and counts hidden Unicode rows", () => {
  for (const text of ["", "abc def ".repeat(80), "你好 e\u0301 ".repeat(80), "a\nb\n", "x\tword"]) {
    for (const width of [2, 5, 17, 80]) {
      const full = wrapText(text, width);
      assert.equal(wrappedLineCount(text, width), full.length);
      for (const limit of [0, 1, 3]) assert.deepEqual(wrapText(text, width, false, limit), full.slice(0, limit));
    }
  }
});

test("bounded width agrees with complete measurement for Unicode and ANSI", () => {
  for (const text of ["", "hello", "你好", "e\u0301", "\u{1F469}\u{200D}\u{1F4BB}", "\x1b[31mcolored\x1b[0m", "a\tb"]) {
    for (let width = 0; width < 15; width++) {
      assert.equal(exceedsTerminalWidth(text, width), terminalWidth(text) > width);
      assert.ok(terminalWidth(fitLine(plainText(text), width)) <= width);
    }
  }
});

test("preview stops consuming graphemes after the visible prefix", () => {
  const original = Intl.Segmenter.prototype.segment;
  let consumed = 0;
  Intl.Segmenter.prototype.segment = function (value: string) {
    const segments = original.call(this, value);
    return {
      [Symbol.iterator]: function* () {
        for (const item of segments) {
          consumed++;
          yield item;
        }
      },
    } as Intl.Segments;
  };
  try {
    const value = "x".repeat(200_000);
    assert.equal(plainText(fitLine(value, 80)), "x".repeat(79) + "…");
    assert.ok(consumed <= 162, `consumed ${consumed} graphemes for 80 cells`);
  } finally {
    Intl.Segmenter.prototype.segment = original;
  }
});

test("fitting content preserves original ANSI and non-ellipsized clipping", () => {
  const text = "\x1b[32mhello\x1b[0m";
  assert.equal(fitLine(text, 5), text);
  assert.equal(plainText(fitLine(text, 3, false)), "hel");
});


test("ASCII fast path agrees with Unicode fallback and preserves wrapping", async () => {
  const { wrapText } = await import("../src/tui/terminal-text.js");
  const samples = ["", "abc", "a b  c", "x".repeat(200), "a\nb", "a\tb"];
  for (const text of samples) {
    for (const width of [2, 3, 8, 40]) {
      const clean = plainText(text);
      assert.equal(terminalWidth(clean), terminalWidth(clean + "\u200b"));
      const reference = wrapText(clean.replace(/[\x20-\x7e]/g, c => c + "\u0301"), width)
        .map(row => row.replace(/\u0301/g, ""));
      assert.deepEqual(wrapText(text, width), reference);
      assert.equal(plainText(fitLine(text, width)), plainText(fitLine("\x1b[32m" + text, width)));
    }
  }
});
