import { test } from "node:test";
import assert from "node:assert/strict";
import { stripVTControlCharacters } from "node:util";
import { DEFAULT_UI } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { wrapInline } from "../src/tui/markdown-inline.js";
import { fitLine, plainText, terminalWidth, truncateCells } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const PIECES = ["parola", " ", "perché", "│ ", "…", "──", "中文", "e\u0301", "\u{1f44d}", "a\u00adb", "\u00a0", "x", "12;34m", "[0m",
  "\x1b[0m", "\x1b[1m", "\x1b[38;2;10;200;30m", "\x1b[48;5;12m", "\x1b[m"];
const CONTROLS = ["\t", "\n", "\r\n", "\r", "\x07", "\x1b\\", "\x1b[2K", "\x1b[12345m", "\x1b[;5m", "\x9b1m", "\x9c", "\x00", "\x7f", "\x1b", "\x1b]8;;file:///a\x1b\\", "\x1b]0;titolo\x07"];

function samples(pieces: readonly string[], count: number): readonly string[] {
  let seed = 11;
  const next = (limit: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % limit; };
  return Array.from({ length: count }, () => Array.from({ length: next(14) }, () => pieces[next(pieces.length)]!).join(""));
}

const fullPlainText = (value: string): string => stripVTControlCharacters(value).replace(/\r\n?/g, "\n")
  .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\t/g, "    ");

function cut(value: string, limit: number): string {
  let used = 0, out = "";
  for (const part of value.split(/(\x1b\[[0-9;]*m)/)) {
    if (part.startsWith("\x1b")) { out += part; continue; }
    for (const { segment } of graphemes.segment(part)) {
      const size = terminalWidth(segment);
      if (used + size > limit) return out;
      out += segment; used += size;
    }
  }
  return out;
}

function rowsBySegment(content: string, width: number): readonly string[] {
  const rows: string[] = [];
  let start = 0;
  while (start < content.length) {
    let end = start, cells = 0, space = -1;
    for (const { segment } of graphemes.segment(content.slice(start))) {
      const size = terminalWidth(segment);
      if (cells + size > width) break;
      if (/\s/.test(segment)) space = end;
      cells += size; end += segment.length;
    }
    if (end < content.length && space > start) end = space;
    if (end === start) end = start + 1;
    rows.push(content.slice(start, end).trimEnd());
    start = end;
    while (content[start] === " ") start++;
  }
  return rows;
}

test("plain text is the same with and without the shortcut for coloured rows", () => {
  for (const text of samples([...PIECES, ...CONTROLS], 6000)) assert.equal(plainText(text), fullPlainText(text), JSON.stringify(text));
  for (const text of samples(PIECES, 3000)) assert.equal(plainText(text), fullPlainText(text), JSON.stringify(text));
});

test("rows cut to a width stop at the same character as when measured one by one", () => {
  for (const text of samples(PIECES, 3000)) for (const width of [1, 2, 7, 20]) {
    if (terminalWidth(text) <= width) { assert.equal(fitLine(text, width), text); continue; }
    if (/^[\x20-\x7e]*$/.test(text)) continue;
    assert.equal(fitLine(text, width), cut(text, width - 1) + "…\x1b[0m\x1b]8;;\x1b\\", JSON.stringify(text));
    assert.equal(truncateCells(text, width), width > 1 ? cut(text, width - 1) + "…" : cut(text, width), JSON.stringify(text));
  }
});

test("paragraphs break at the same words as when measured one by one", () => {
  const words = ["parola", " ", " ", "perché", "\u00a0", "lunghissimaparolasenzaspazi", "中文", "\u{1f44d}", "e\u0301", "città "];
  for (const pieces of [words, words.slice(0, 6)]) for (const text of samples(pieces, 2000)) for (const width of [2, 9, 24]) {
    if (!text) continue;
    assert.deepEqual(wrapInline(text, width, theme).map(plainText), rowsBySegment(text, width), JSON.stringify([text, width]));
  }
});
