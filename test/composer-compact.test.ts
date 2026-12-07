import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { fitLine, terminalWidth } from "../src/tui/terminal-text.js";

test("compact composer fills the same rectangle when a truncated placeholder closes ANSI hyperlinks", () => {
  let width = 60;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, composerPadding: () => true,
    composerStyle: text => `\x1b[48;2;40;42;54m${text}\x1b[0m`,
    placeholder: () => fitLine("\x1b[2mAsk Talos to do anything · Usage left: 5h ~93% · 7d ~67%\x1b[0m", width - 10) });
  const probe = input as unknown as { cols(): number; rows(): number; contentColumns: number;
    layout(): { lines: string[]; inputStart: number; cursorCol: number } };
  probe.cols = () => width; probe.rows = () => 20;
  for (const cols of [60, 45, 32, 80, 53]) {
    width = cols; probe.contentColumns = cols;
    const view = probe.layout();
    const rows = view.lines.slice(view.inputStart - 1, view.inputStart + 2);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map(terminalWidth), [cols - 2, cols - 2, cols - 2], `width=${cols}`);
    assert.equal(view.cursorCol, 4);
  }
});
