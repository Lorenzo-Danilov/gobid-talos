import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

interface Probe { displayCols(): number; rows(): number; layout(): { lines: string[]; inputStart: number } }

function running(footer: readonly string[]): { input: BottomInput; probe: Probe } {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [...footer], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit() {} });
  const probe = input as unknown as Probe;
  probe.displayCols = () => 110; probe.rows = () => 30;
  input.setStatus("Working");
  return { input, probe };
}

test("the running status row sits directly on top of the composer", () => {
  const { input, probe } = running([]);
  try {
    const view = probe.layout(), text = view.lines.map(line => plainText(line));
    const status = text.findIndex(line => line.includes("Working"));
    assert.ok(status >= 0);
    assert.equal(view.inputStart, status + 1);
    assert.ok(!text.slice(status, view.inputStart + 1).some(line => line.trim() === ""));
  } finally { input.setStatus(null); }
});

test("content between the status row and the composer keeps its separating blank row", () => {
  const { input, probe } = running(["footer row"]);
  try {
    const text = probe.layout().lines.map(line => plainText(line));
    const status = text.findIndex(line => line.includes("Working"));
    assert.equal(text[status + 1], "");
    assert.equal(text[status + 2], "footer row");
  } finally { input.setStatus(null); }
});

test("the status band has the same left edge and width as the composer", () => {
  for (const width of [60, 110, 170]) {
    const stripe = (text: string) => `\x1b[48;2;1;2;3m${text}\x1b[0m`;
    const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "",
      rowStripe: stripe, composerStyle: stripe, onSubmit: async () => {}, onQuit() {} });
    const probe = input as unknown as Probe;
    probe.displayCols = () => width; probe.rows = () => 30;
    input.setStatus("Working");
    try {
      const view = probe.layout();
      const status = view.lines.find(line => plainText(line).includes("Working"))!, composer = view.lines[view.inputStart]!;
      const band = (line: string) => { const start = line.indexOf("\x1b[48;2;1;2;3m"); return { left: plainText(line.slice(0, start)), cells: terminalWidth(line.slice(start)) }; };
      assert.deepEqual(band(status), band(composer), `width ${width}`);
      assert.equal(band(status).left, " ");
    } finally { input.setStatus(null); }
  }
});
