import { test } from "node:test";
import assert from "node:assert/strict";
import { TextSelection } from "../src/tui/text-selection.js";
import { clipboardCommands } from "../src/tui/clipboard-text.js";
import { plainText } from "../src/tui/terminal-text.js";

test("dragging in either direction copies only selected text without ANSI or trailing padding", () => {
  for (const reverse of [false, true]) {
    const selection = new TextSelection();
    const lines = ["\x1b[31mHello world\x1b[0m   ", "second line   "];
    selection.begin(reverse ? 6 : 7, reverse ? 2 : 1, lines);
    selection.move(reverse ? 7 : 6, reverse ? 1 : 2);
    assert.equal(selection.text(), "world\nsecond");
    assert.deepEqual(selection.render().map(plainText), lines.map(plainText));
    selection.clear(); assert.equal(selection.active, false);
  }
});

test("clicks copy nothing and Unicode selections use terminal cells", () => {
  const selection = new TextSelection();
  selection.begin(1, 1, ["A界e\u0301Z"]);
  assert.equal(selection.text(), "");
  selection.move(4, 1);
  assert.equal(selection.text(), "A界e\u0301");
  assert.ok(selection.render()[0]!.includes("\x1b[7m"));
});

test("WSL writes Windows clipboard through stdin", () => {
  const commands = clipboardCommands("linux", { WSL_DISTRO_NAME: "Ubuntu" });
  assert.equal(commands[0]!.command, "powershell.exe");
  assert.ok(commands[0]!.args.some(arg => arg.includes("ReadToEnd()")));
});


test("word selection respects terminal cells, Unicode and single-character words", () => {
  const selection = new TextSelection();
  const line = "café 界 q";
  for (const [column, expected] of [[2, "café"], [6, "界"], [7, "界"], [9, "q"]] as const) {
    assert.equal(selection.selectWord(column, 1, [line]), true);
    assert.equal(selection.text(), expected);
    assert.ok(selection.render()[0]!.includes("\x1b[7m"));
    selection.finish(); assert.equal(selection.active, true); assert.equal(selection.dragging, false);
  }
  assert.equal(selection.selectWord(5, 1, [line]), false);
});

test("persistent highlighting allows unselected rows to update and detects moved text", () => {
  const selection = new TextSelection();
  selection.selectWord(6, 1, ["one selected word", "old response"]); selection.finish();
  const next = ["one selected word", "new response"];
  assert.equal(selection.matches(next), true);
  assert.match(selection.render(next)[1]!, /new response/);
  assert.equal(selection.matches(["a different selected row", "new response"]), false);
});

test("with the sidebar open a selection copies only the chat column, never the sidebar", () => {
  const pad = (text: string) => text + " ".repeat(20 - text.length);
  const lines = [pad("{") + "\x1b[21G\x1b[90m│\x1b[0m Context   9%", pad('  "a": true,') + "\x1b[21G│ Active 91,515", pad("}") + "\x1b[21G│ MCP 1/1"];
  const selection = new TextSelection();
  selection.begin(1, 1, lines, 20);
  selection.move(60, 3);
  assert.equal(selection.text(), '{\n  "a": true,\n}');
  for (const row of selection.render()) assert.doesNotMatch(row.split("│").slice(1).join("│"), /\x1b\[7m/);
  const word = new TextSelection();
  assert.equal(word.selectWord(25, 1, lines, 20), false);
  const full = new TextSelection();
  full.begin(1, 1, ["abc │ side"]);
  full.move(20, 1);
  assert.equal(full.text(), "abc │ side", "without a sidebar the whole row stays selectable");
});
