import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { VIM_START, vimKey, type VimState } from "../src/tui/vim-keys.js";

const ESC = "\x1b";
function type(text: string, keys: string, cursor = 0, start: VimState = { ...VIM_START, mode: "normal" }) {
  let state = start, value = text, at = cursor;
  for (const char of keys) {
    const result = vimKey(state, value, at, char === ESC ? { name: "escape" } : { text: char });
    if (result) ({ state } = result), value = result.text, at = result.cursor;
    else if (state.mode === "insert" && char !== ESC) { value = value.slice(0, at) + char + value.slice(at); at += char.length; }
  }
  return { text: value, cursor: at, state };
}
const outcome = (text: string, keys: string, cursor = 0) => { const { text: value, cursor: at, state } = type(text, keys, cursor); return [value, at, state.mode]; };

test("motions move like Vim, counts included", () => {
  const line = "uno due-tre  quattro";
  for (const [keys, cursor, from] of [["w", 4], ["ww", 7], ["2w", 7], ["W", 4], ["2W", 13], ["e", 2], ["ee", 6], ["$", 19], ["$b", 13], ["$2b", 8], ["fe", 6], ["te", 5], ["fe;", 10], ["fe;,", 6], ["3l", 3], ["$0", 0], ["gg", 0, 9], ["G", 19], ["Fd", 4, 10], ["99l", 19]] as const)
    assert.equal(type(line, keys, from ?? 0).cursor, cursor, keys);
  assert.equal(type("   testo", "^", 6).cursor, 3);
});

test("operators combine with motions and text objects", () => {
  for (const [text, keys, expected, from] of [
    ["uno due tre", "dw", "due tre"], ["uno due tre", "d2w", "tre"], ["uno due tre", "2dw", "tre"], ["uno due tre", "de", " due tre"], ["uno due tre", "d$", "uno ", 4], ["uno due tre", "D", "uno ", 4],
    ["uno due tre", "db", "uno tre", 8], ["uno due tre", "dtt", "tre"], ["uno due tre", "dft", "re"], ["uno due tre", "diw", "uno  tre", 5], ["uno due tre", "daw", "uno tre", 5], ["uno due", "daw", "uno", 5],
    ["f(a, (b), c) x", "di(", "f() x", 3], ["f(a, (b), c) x", "da(", "f x", 3], ["dì \"ciao mondo\" ora", "di\"", "dì \"\" ora", 6], ["uno", "dd", ""], ["abc", "x", "bc"], ["abcd", "2x", "cd"], ["abc", "X", "bc", 1],
  ] as const) assert.equal(type(text, keys, from ?? 0).text, expected, `${keys} on ${text}`);
  assert.deepEqual(outcome("uno due tre", "cwqui" + ESC), ["qui due tre", 2, "normal"]);
  assert.deepEqual(outcome("a due", "cwqui" + ESC), ["qui due", 2, "normal"]);
  assert.deepEqual(outcome("uno due", "ccnuovo" + ESC), ["nuovo", 4, "normal"]);
  assert.deepEqual(outcome("abc", "sX" + ESC), ["Xbc", 0, "normal"]);
});

test("copy, paste, replace, case, undo and repeat", () => {
  assert.equal(type("uno due", "yw$p").text, "uno dueuno ");
  assert.equal(type("ab", "xp").text, "ba"); assert.equal(type("ab", "yyP").text, "abab");
  assert.equal(type("abc", "2rz").text, "zzc"); assert.equal(type("abc", "9rz").text, "abc"); assert.equal(type("aBc", "3~").text, "AbC");
  assert.equal(type("uno due tre", "dwdwu").text, "due tre"); assert.equal(type("uno due tre", "dwdwuu").text, "uno due tre"); assert.equal(type("uno due tre", "dwuU").text, "due tre");
  assert.equal(type("uno due tre", "dw.").text, "tre");
  assert.equal(type("uno due tre", "cwX" + ESC + "w.").text, "X X tre"); assert.equal(type("ab", "iX" + ESC + "u").text, "ab");
  assert.equal(type("ab", "A!" + ESC + ".").text, "ab!!");
});

test("unknown and unfinished keys never change the text", () => {
  for (const keys of ["d", "dq", "2", "gx", "f", "fz", "di(", "q", "è", "d" + ESC + "w"]) assert.equal(type("uno due", keys).text, "uno due", keys);
  for (const keys of "hlwbeWBE0^$xXDpPuU.~;,jkG") assert.doesNotThrow(() => type("", keys));
  assert.equal(vimKey({ ...VIM_START, mode: "normal" }, "", 0, { text: "/" })?.passThrough, true);
});

test("the field uses Vim keys only when they are on, and Escape leaves typing before stopping the work", t => {
  const sent: string[] = [];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async line => { sent.push(line); }, onQuit: () => {} });
  const probe = input as unknown as { render(): void; active: boolean; buffer: string; cursor: number; running: boolean; feed(text: string, flush?: boolean): void; stopRun(): void };
  let stopped = 0; probe.render = () => {}; probe.active = true; probe.stopRun = () => { stopped++; }; t.after(() => { probe.active = false; });
  probe.feed("ciao mondo"); probe.feed(ESC, true); probe.feed("x"); assert.equal(probe.buffer, "ciao mondox");
  probe.buffer = ""; probe.cursor = 0; input.setVimKeys(true);
  probe.feed("ciao mondo"); probe.running = true; probe.feed(ESC, true); assert.equal(stopped, 0); assert.equal(input.vimMode, "normal");
  probe.feed("0dw"); assert.equal(probe.buffer, "mondo");
  probe.feed(ESC, true); assert.equal(stopped, 1);
  probe.running = false; probe.feed("\r"); assert.equal(input.vimMode, "insert");
  input.setVimKeys(false); assert.equal(input.vimMode, undefined);
});

test("v selects characters, V selects lines, and the commands work on the selection", () => {
  for (const [text, keys, expected, from] of [
    ["uno due tre", "vd", "no due tre"], ["uno due tre", "ved", " due tre"], ["uno due tre", "vwx", "ue tre"], ["uno due tre", "vbd", "uno re", 8], ["uno due tre", "viwd", "uno  tre", 5],
    ["uno due", "v$d", ""], ["uno due", "veU", "UNO due"], ["UNO", "vlu", "unO"], ["aBc", "v2l~", "AbC"], ["abcd", "vlrz", "zzcd"], ["uno due", "veyw" + "vep", "uno uno"], ["uno due", "vlohd", "o due", 0],
    ["a\nb\nc", "Vd", "b\nc"], ["a\nb\nc", "Vjd", "c"], ["uno\ndue\ntre", "Vkd", "tre", 5], ["uno\ndue", "vD", "due"], ["uno\ndue", "VjJ", "uno due"], ["uno due", "vfdd", "ue"], ["uno due", "v2iq", "uno due"],
  ] as const) assert.equal(type(text, keys, from ?? 0).text, expected, `${keys} on ${text}`);
  assert.deepEqual(outcome("uno due", "vecqui" + ESC), ["qui due", 2, "normal"]);
  assert.deepEqual(outcome("uno\ndue", "Vcqui" + ESC), ["qui\ndue", 2, "normal"]);
  assert.deepEqual(outcome("uno due", "ve" + ESC), ["uno due", 2, "normal"]);
  assert.deepEqual(outcome("uno due", "vv"), ["uno due", 0, "normal"]); assert.equal(outcome("uno due", "vV")[2], "visual-line"); assert.equal(outcome("", "v")[2], "normal");
  assert.equal(type("uno due tre", "ved.").text, "e tre"); assert.equal(type("uno due", "vedu").text, "uno due");
  for (const keys of "hlwbeWBE0^$xXDpPuU~;,jkGoJyYsSc") assert.doesNotThrow(() => type("uno\ndue", "v" + keys));
});

test("the selected text is highlighted and arrows extend it without opening past messages", t => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { render(): void; active: boolean; buffer: string; feed(text: string, flush?: boolean): void; layout(): { lines: string[] } };
  probe.render = () => {}; probe.active = true; t.after(() => { probe.active = false; });
  input.setVimKeys(true); probe.feed("ciao mondo"); probe.feed(ESC, true); probe.feed("0v\x1b[C\x1b[C\x1b[A");
  const lines = probe.layout().lines.join("\n");
  assert.ok(lines.includes("\x1b[7mcia\x1b[27mo mondo")); assert.match(lines, /VISUA/);
  probe.feed("d"); assert.equal(probe.buffer, "o mondo"); probe.feed("\x1a"); assert.equal(probe.buffer, "ciao mondo");
});
