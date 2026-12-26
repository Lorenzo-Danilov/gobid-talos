import { test } from "node:test";
import assert from "node:assert/strict";
import { SelectorMouseInput } from "../src/tui/selector-mouse.js";
import { automaticThemeName } from "../src/tui/startup-theme.js";
import { BUILTIN_THEMES } from "../src/tui/theme.js";
import { ThemeFollow } from "../src/tui/theme-follow.js";

function follow(options: { wanted?: boolean; answers?: boolean } = {}) {
  const written: string[] = [], modes: string[] = [], clock = { now: 10_000 };
  const theme = new ThemeFollow({ wanted: () => options.wanted ?? true, answers: () => options.answers ?? true, write: text => { written.push(text); }, changed: mode => { modes.push(mode); }, now: () => clock.now });
  return { theme, written, modes, clock };
}
const ASK = "\x1b]11;?\x07";

test("the terminal is asked when it comes back to the front and its answers never reach the field", () => {
  const { theme, written, modes, clock } = follow();
  theme.start(); assert.deepEqual(written, ["\x1b[?2031h", ASK]);
  assert.equal(theme.take("ci\x1b]11;rgb:ffff/ffff/ffff\x1b\\ao"), "ciao"); assert.equal(theme.take("\x1b[?997;1n"), ""); assert.equal(theme.take("\x1b[?997;2nx"), "x"); assert.deepEqual(modes, ["light", "dark", "light"]);
  theme.focused(); assert.equal(written.length, 2); clock.now += 5000; theme.focused(); assert.equal(written.at(-1), ASK);
  assert.equal(theme.take("a\x1b]11;rgb:1010/10"), "a"); assert.equal(theme.take("10/1010\x07b"), "b"); assert.equal(modes.at(-1), "dark");
  assert.equal(theme.take("\x1b"), "\x1b"); assert.equal(theme.take("\x1b[A"), "\x1b[A");
  theme.stop(); assert.equal(written.at(-1), "\x1b[?2031l");
});

test("with a theme chosen by hand, or a silent terminal, nothing is asked", () => {
  const chosen = follow({ wanted: false }); chosen.theme.start(); chosen.theme.focused(); assert.deepEqual(chosen.written, []);
  assert.equal(chosen.theme.take("\x1b[?997;2n"), ""); assert.deepEqual(chosen.modes, []);
  const silent = follow({ answers: false }); silent.theme.start(); silent.theme.focused(); assert.deepEqual(silent.written, ["\x1b[?2031h"]);
});

test("a late answer never types into a menu", () => {
  const typed: string[] = [], input = new SelectorMouseInput(text => { typed.push(text); }, () => {});
  input.push("\x1b[?997;1n"); input.push("\x1b]11;rgb:0000/0000/0000\x07"); input.push("y"); assert.deepEqual(typed, ["y"]); input.dispose();
});

test("the two automatic themes can be chosen, and a missing one falls back", () => {
  const name = (mode: "light" | "dark" | null, chosen: object) => automaticThemeName(mode, {}, BUILTIN_THEMES, chosen);
  assert.equal(name("light", {}), "gobidgroup-white"); assert.equal(name("dark", {}), "gobidgroup-dark");
  assert.equal(name("light", { themeLight: "gobidgroup-light" }), "gobidgroup-light"); assert.equal(name("dark", { themeDark: "gobidgroup-rose", themeLight: "gobidgroup-light" }), "gobidgroup-rose");
  assert.equal(name("dark", { themeDark: "sparito" }), "gobidgroup-dark"); assert.equal(typeof name(null, {}), "string");
});
