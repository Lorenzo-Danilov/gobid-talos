import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { SelectionScreen } from "../src/tui/selection-screen.js";
import { rangeText } from "../src/tui/selection-text.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const rows = Array.from({ length: 50 }, (_, i) => ` riga ${i + 1} testo`);

test("a range keeps partial ends, wide characters and drops the margin", () => {
  assert.equal(rangeText(["abcdef", "ghi"], { row: 0, cell: 2 }, { row: 1, cell: 1 }), "cdef\ngh");
  assert.equal(rangeText(["abcdef"], { row: 0, cell: 4 }, { row: 0, cell: 1 }), "bcde");
  assert.equal(rangeText(["a世界b"], { row: 0, cell: 1 }, { row: 0, cell: 2 }), "世");
  assert.equal(rangeText([" uno", " due"], { row: 0, cell: 0 }, { row: 1, cell: Infinity }), "uno\ndue");
});

test("the keyboard selects more text than fits on the screen and Enter copies it", () => {
  const copied: string[] = [], screen = new SelectionScreen(rows, 0, { copy: text => { copied.push(text); }, start: 0 });
  for (const row of screen.render(40, 12)) assert.ok(terminalWidth(row) < 40);
  screen.key("", { name: "home" });
  for (let i = 0; i < 30; i++) { screen.key("", { name: "down", shift: true }); screen.render(40, 12); }
  assert.match(screen.render(40, 12).map(plainText).join("\n"), /riga 31 testo/);
  screen.key("", { name: "end", shift: true });
  assert.equal(screen.key("", { name: "return" }), "close");
  assert.deepEqual(copied[0]!.split("\n").length, 31);
  assert.match(copied[0]!, /^riga 1 testo\n[\s\S]*riga 31 testo$/);
});

test("Escape first drops the selection, then leaves; Enter without selection copies the row", () => {
  const copied: string[] = [], screen = new SelectionScreen(rows, 0, { copy: text => { copied.push(text); }, start: 4 });
  screen.render(40, 12); screen.key(" ", {});
  assert.equal(screen.key("", { name: "escape" }), undefined);
  assert.equal(screen.key("", { name: "return" }), "close");
  assert.deepEqual(copied, ["riga 5 testo"]);
  assert.equal(new SelectionScreen(rows, 0, { copy: () => assert.fail() }).key("", { name: "escape" }), "close");
});

test("inside the mode the mouse places the cursor, drags and extends with Shift", () => {
  const copied: string[] = [], screen = new SelectionScreen(rows, 0, { copy: text => { copied.push(text); }, start: 0 });
  screen.render(40, 12);
  screen.pointerEvent(2, 2, { type: "down", button: "left" }); screen.pointerEvent(2, 2, { type: "up", button: "left" });
  screen.pointerEvent(7, 4, { type: "down", button: "left", shift: true });
  screen.key("", { name: "return" });
  assert.equal(copied[0], "riga 1 testo\nriga 2 testo\nriga 3");
});

async function chat() {
  const copied: string[] = [];
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {}, copySelection: async text => { copied.push(text); return true; } });
  const p = ui as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; screen: unknown; copyNoticeTimer?: NodeJS.Timeout; scrollOffset: number; cols(): number; rows(): number; feed(s: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 20;
  ui.write(rows.join("\n") + "\n"); ui.refresh(); await new Promise(resolve => setTimeout(resolve, 40));
  const find = (text: string) => p.paintedRows.findIndex(row => plainText(row).includes(text)) + 1;
  return { ui, p, copied, find, close: () => { clearTimeout(p.copyNoticeTimer); p.active = false; } };
}

test("Shift+click copies from the last click even after scrolling", async () => {
  const original = process.stdout.write;
  process.stdout.write = (() => true) as typeof process.stdout.write;
  const f = await chat();
  try {
    const last = f.find("riga 50 testo");
    f.p.feed(`\x1b[<0;14;${last}M`); f.p.feed(`\x1b[<0;14;${last}m`);
    for (let i = 0; i < 6; i++) f.p.feed("\x1b[<64;5;5M");
    f.ui.refresh(); await new Promise(resolve => setTimeout(resolve, 40));
    const first = f.find("riga 25 testo");
    assert.ok(first > 0, "the older row is on the screen");
    f.p.feed(`\x1b[<4;2;${first}M`); f.p.feed(`\x1b[<36;3;${first}M`); f.p.feed(`\x1b[<4;3;${first}m`);
    assert.equal((f.ui as unknown as { textSelection: { active: boolean } }).textSelection.active, true, "the highlight stays");
    assert.equal(f.copied.length, 1);
    assert.equal(f.copied[0]!.split("\n").length, 26);
    assert.match(f.copied[0]!, /^riga 25 testo\n[\s\S]*riga 50 testo$/);
  } finally { f.close(); process.stdout.write = original; }
});

test("Alt+M opens the mode on the visible text and Escape returns to the chat", async () => {
  const original = process.stdout.write;
  process.stdout.write = (() => true) as typeof process.stdout.write;
  const f = await chat();
  try {
    f.p.feed("\x1bm");
    assert.ok(f.p.screen instanceof SelectionScreen);
    f.p.feed("\x1b[1;2A"); f.p.feed("\r");
    assert.equal(f.p.screen, null);
    assert.equal(f.copied.length, 1);
    f.p.feed("\x1bm"); f.ui.refresh(); await new Promise(resolve => setTimeout(resolve, 40));
    const from = f.find("riga 48 testo"), to = f.find("riga 50 testo");
    f.p.feed(`\x1b[<0;2;${from}M`); f.p.feed(`\x1b[<0;2;${from}m`); f.p.feed(`\x1b[<4;14;${to}M`); f.p.feed(`\x1b[<4;14;${to}m`); f.p.feed("\r");
    assert.equal(f.copied.at(-1), "riga 48 testo\nriga 49 testo\nriga 50 testo");
    f.p.feed("\x1bm"); f.p.feed("q");
    assert.equal(f.p.screen, null);
  } finally { f.close(); process.stdout.write = original; }
});
