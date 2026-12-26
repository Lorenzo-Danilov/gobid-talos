import assert from "node:assert/strict";
import { test } from "node:test";
import { TerminalBuffer } from "../src/core/terminal-buffer.js";
import { keyStep, planInput, textSteps, TypedLines } from "../src/core/terminal-keys.js";

const screen = (text: string, columns = 10, rows = 4): TerminalBuffer => {
  const buffer = new TerminalBuffer(columns, rows);
  buffer.feed(text);
  return buffer;
};
const steps = (text: string, ...keys: string[]) => [...textSteps(text)!, ...keys.map(key => keyStep(key, false)!)];
const empty = { text: "", uncertain: false };

test("the screen follows cursor moves, erasures and carriage returns", () => {
  assert.deepEqual(screen("abc\r\ndef\x1b[1;2HX\x1b[2;1H\x1b[K").lines(), ["aXc"]);
  assert.deepEqual(screen("50%\r100%").lines(), ["100%"]);
  assert.deepEqual(screen("abcdef\x1b[3D\x1b[2P").lines(), ["abcf"]);
  assert.deepEqual(screen("uno\r\ndue\r\ntre\x1b[2J\x1b[Hnuovo").lines(), ["nuovo"]);
});

test("wrapped rows are read as one line and old rows move to the history", () => {
  assert.deepEqual(screen("0123456789abc").lines(), ["0123456789abc"]);
  const buffer = screen("0123456789abc\r\nb\r\nc\r\nd\r\ne");
  assert.deepEqual(buffer.lines(), ["b", "c", "d", "e"]);
  assert.equal(buffer.pastLines(5).join("|"), "0123456789abc");
});

test("the full screen of a program disappears when it ends", () => {
  const buffer = screen("prompt\x1b[?1049h\x1b[Heditor");
  assert.equal(buffer.alternate, true);
  assert.deepEqual(buffer.lines(), ["editor"]);
  buffer.feed("\x1b[?1049l");
  assert.deepEqual(buffer.lines(), ["prompt"]);
});

test("sequences split between two reads and long titles leave no residue", () => {
  const buffer = screen("a\x1b[");
  buffer.feed("31mb\x1b]0;tit");
  buffer.feed("olo\x1b");
  buffer.feed("\\c\x1b(0q\x1b(Bq");
  assert.deepEqual(buffer.lines(), ["abc─q"]);
});

test("scroll regions, wide characters and cursor questions work", () => {
  assert.deepEqual(screen("1\r\n2\r\n3\r\n4\x1b[2;3r\x1b[3;1H\nX").lines(), ["1", "3", "X", "4"]);
  assert.deepEqual(screen("日本\x1b[3GX").lines(), ["日X"]);
  assert.equal(new TerminalBuffer(10, 4).feed("ab\x1b[6n"), "\x1b[1;3R");
});

test("the line at the cursor keeps the space before new text", () => {
  assert.equal(screen("$ touch ", 20).cursorLine("a"), "$ touch a");
  assert.equal(screen("$ touch abc", 6).cursorLine(), "$ touch abc");
});

test("typed text is collected across writes and Enter closes the command", () => {
  const first = planInput(empty, steps("touch "));
  assert.deepEqual(first.line, { text: "touch ", uncertain: false });
  const second = planInput(first.line, steps("a", "enter"));
  assert.ok(second.commands.includes("touch a"));
  assert.deepEqual(second.line, empty);
  assert.deepEqual(planInput(empty, steps("a\nb\n")).commands, ["a", "b"]);
});

test("a line changed by special keys is never taken for known", () => {
  assert.equal(planInput(empty, steps("", "up", "enter")).unseenEdit, true);
  const edited = planInput(empty, steps("ls", "tab"));
  assert.equal(edited.line.uncertain, true);
  const later = planInput(edited.line, steps("", "enter"));
  assert.equal(later.unseenEdit, false);
  assert.equal(later.uncertain, true);
  assert.equal(planInput(edited.line, steps("", "ctrl+c")).line.uncertain, false);
  assert.equal(textSteps("a\x1b[A"), undefined);
  assert.equal(keyStep("ctrl+1", false), undefined);
  assert.equal(keyStep("up", true)!.data, "\x1bOA");
});

test("what the person types is rebuilt without arrows and corrections", () => {
  const typed = new TypedLines();
  for (const part of ["segrr\x7fet", "\x1b[", "Co\r", "seconda"]) typed.push(part);
  assert.deepEqual(typed.all(), ["segreto", "seconda"]);
});
