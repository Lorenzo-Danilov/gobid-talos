import { test } from "node:test";
import assert from "node:assert/strict";
import { composeUnderlay, stackUnderlays, underlayRow } from "../src/tui/underlay-composite.js";
import { paintBackground } from "../src/tui/mod-pane-background.js";
import { plainText } from "../src/tui/terminal-text.js";

const BG = "\x1b[48;2;32;48;64m";

test("a layer keeps only painted cells: visible characters and spaces on a background", () => {
  const row = underlayRow("ab " + BG + "  \x1b[49m c", 8);
  assert.deepEqual(row.map(cell => cell?.ch ?? null), ["a", "b", null, " ", " ", null, "c", null]);
  assert.equal(row[3]!.sgr, BG);
});

test("composition paints only default-background spaces and restores the frame's own style", () => {
  const layer = underlayRow(paintBackground([""], 6, "#203040")[0]!, 6);
  const out = composeUnderlay("\x1b[31mhi\x1b[0m  " + BG + " x", layer);
  assert.equal(plainText(out), "hi   x");
  assert.ok(out.includes("\x1b[31mhi"));
  assert.equal(out.split(BG).length - 1, 2 + 1);
  assert.equal(composeUnderlay("plain", undefined), "plain");
});

test("a frame line shorter than the layer is extended with the layer's cells", () => {
  const out = composeUnderlay("ab", underlayRow("....", 4));
  assert.equal(plainText(out), "ab..");
});

test("the first layer wins each cell and later layers fill the gaps", () => {
  const top = underlayRow("A   ", 4), bottom = underlayRow("bbbb", 4);
  assert.deepEqual(stackUnderlays([[top], [bottom]], 2)[0]!.map(cell => cell?.ch), ["A", "b", "b", "b"]);
  assert.deepEqual(stackUnderlays([[top]], 2)[1], []);
});

test("hyperlinks and wide characters keep their columns", () => {
  const link = "\x1b]8;;https://gobidgroup.com\x1b\\x\x1b]8;;\x1b\\";
  const out = composeUnderlay(link + " \u65e5 ", underlayRow(".....", 5));
  assert.equal(plainText(out), "x.\u65e5.");
});
