import { test } from "node:test";
import assert from "node:assert/strict";
import { COMPACT_SCANNER_WIDTH, SCANNER_WIDTH, scannerCycle, scannerDots, scannerLevels } from "../src/tui/scanner-dots.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

test("the head sweeps right, pauses, sweeps back and pauses, with a fading trail behind it", () => {
  const heads = Array.from({ length: scannerCycle(SCANNER_WIDTH) }, (_, frame) => scannerLevels(frame).indexOf(0));
  assert.deepEqual(heads.slice(0, 8), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(heads.slice(10, 17), [6, 5, 4, 3, 2, 1, 0]);
  assert.deepEqual(scannerLevels(5), [-1, -1, 3, 2, 1, 0, -1, -1]);
  assert.deepEqual(scannerLevels(12), [-1, -1, -1, -1, 0, 1, 2, 3]);
  assert.equal(scannerDots(5), "⬝⬝■■■■⬝⬝");
  assert.equal(scannerDots(scannerCycle(SCANNER_WIDTH) + 5), scannerDots(5), "the cycle repeats");
  assert.equal(scannerDots(scannerCycle(SCANNER_WIDTH) - 1), "⬝".repeat(8), "the trail fades out during the pause");
  for (let frame = 0; frame < 60; frame++) {
    assert.equal(terminalWidth(scannerDots(frame)), SCANNER_WIDTH);
    assert.equal(terminalWidth(scannerDots(frame, undefined, COMPACT_SCANNER_WIDTH)), COMPACT_SCANNER_WIDTH);
  }
});

test("the status row shows the scanner in place of the bullet and keeps the composer width", () => {
  for (const width of [60, 120]) {
    const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "",
      statusSpinner: (frame, columns) => scannerDots(frame, undefined, columns < 100 ? COMPACT_SCANNER_WIDTH : SCANNER_WIDTH),
      onSubmit: async () => {}, onQuit() {} });
    const probe = input as unknown as { displayCols(): number; rows(): number; frame: number; layout(): { lines: string[] } };
    probe.displayCols = () => width; probe.rows = () => 30; probe.frame = 3;
    input.setStatus("Working");
    try {
      const row = plainText(probe.layout().lines.find(line => plainText(line).includes("Working"))!);
      const dots = width < 100 ? COMPACT_SCANNER_WIDTH : SCANNER_WIDTH;
      assert.equal(row.slice(0, 2 + dots), "  " + scannerDots(3, undefined, dots), `${width} colonne`);
      assert.ok(!row.includes("•"));
      assert.ok(terminalWidth(row) <= width - 2);
    } finally { input.setStatus(null); }
  }
});
