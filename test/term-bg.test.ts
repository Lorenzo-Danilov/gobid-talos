import { test } from "node:test";
import assert from "node:assert/strict";
import { splitTerminalReplies } from "../src/tui/term-bg.js";

test("le risposte OSC 11 e DA1 vengono tolte e i tasti premuti restano", () => {
  const replies = splitTerminalReplies("ab\x1b]11;rgb:ffff/ffff/ffff\x1b\\c\x1b[?64;1;22cd");
  assert.deepEqual(replies, { mode: "light", answered: true, rest: "abcd" });
});

test("un terminale senza OSC 11 risponde solo a DA1 e la richiesta si chiude subito", () => {
  assert.deepEqual(splitTerminalReplies("x\x1b[?1;2c"), { mode: null, answered: true, rest: "x" });
});

test("senza risposte i byte digitati restano intatti", () => {
  assert.deepEqual(splitTerminalReplies("zq\r"), { mode: null, answered: false, rest: "zq\r" });
  assert.deepEqual(splitTerminalReplies("\x1b]11;rgb:0000/0000/0000\x07"), { mode: "dark", answered: false, rest: "" });
});
