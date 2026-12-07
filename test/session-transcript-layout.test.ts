import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionTranscriptLayout } from "../src/tui/session-transcript-layout.js";
import { wrapText } from "../src/tui/terminal-text.js";

function fixture() {
  const calls: string[] = [];
  const layout = new SessionTranscriptLayout((text, width, wordWrap) => {
    calls.push(text);
    return wrapText(text, width, wordWrap);
  });
  return { layout, calls };
}

test("block layout is identical to full transcript wrapping, including Unicode and blank lines", () => {
  const { layout } = fixture();
  const transcripts = [
    ["Task", "usage", "first\n\nsecond\n", "last\n"],
    ["", "\n", " leading and trailing  ", ""],
    ["à e\u0301 漢字", "wide 界 with words and averylongword", "\tcolumns\r\nnew line"],
    ["repeat", "repeat", "one\n\ntwo"],
  ];
  for (const width of [2, 9, 28, 98]) {
    for (const blocks of transcripts) {
      assert.deepEqual(layout.lines("one", blocks, width), wrapText(blocks.filter(Boolean).join("\n\n"), width, true));
    }
  }
});

test("unchanged blocks survive streaming, ticks, worker switches and transcript trimming", () => {
  const { layout, calls } = fixture();
  const blocks = ["Task", "Input: 100", "tool output ".repeat(300), "partial"];
  const first = layout.lines("one", blocks, 80);
  assert.equal(calls.length, 4);
  assert.equal(layout.lines("one", [...blocks], 80), first);
  layout.lines("two", ["second worker"], 80);
  assert.equal(layout.lines("one", blocks, 80), first);
  assert.equal(calls.length, 5, "switching back must not reflow the worker history");
  const updated = [...blocks.slice(0, -1), "partial response"];
  assert.deepEqual(layout.lines("one", updated, 80), wrapText(updated.join("\n\n"), 80, true));
  assert.equal(calls.length, 6, "only the streamed tail is reflowed");
  layout.lines("one", updated.slice(1), 80);
  assert.equal(calls.length, 6, "evicting old transcript entries reuses retained blocks");
  const resized = layout.lines("one", updated.slice(1), 28);
  assert.deepEqual(resized, wrapText(updated.slice(1).join("\n\n"), 28, true));
  assert.equal(calls.length, 9, "resize reflows every retained block");
});

test("cache is bounded and an evicted worker can be reconstructed without losing text", () => {
  const { layout, calls } = fixture();
  for (let i = 0; i < 9; i++) layout.lines(String(i), [`worker ${i}`], 30);
  assert.equal(calls.length, 9);
  assert.deepEqual(layout.lines("0", ["worker 0"], 30), ["worker 0"]);
  assert.equal(calls.length, 10);
  assert.deepEqual(layout.lines("8", ["worker 8"], 30), ["worker 8"]);
  assert.equal(calls.length, 10);
});
