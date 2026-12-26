import { test } from "node:test";
import assert from "node:assert/strict";
import { showsTabProgress, TabProgress, tabProgressState } from "../src/tui/tab-progress.js";
import { useUiPreferences } from "../src/tui/ui-preferences.js";

const task = (status: string) => ({ title: "x", status });

test("the tab shows work, plan steps, a question and then nothing", () => {
  assert.equal(tabProgressState({ busy: false }), "0;0"); assert.equal(tabProgressState({ busy: true }), "3;0");
  assert.equal(tabProgressState({ busy: true, tasks: [task("completed"), task("running"), task("pending"), task("pending")] }), "1;25");
  assert.equal(tabProgressState({ busy: true, waiting: true, tasks: [task("completed"), task("running")] }), "4;50"); assert.equal(tabProgressState({ busy: false, waiting: true }), "4;100");
});

test("only terminals that draw it receive it, unless the user decides", t => {
  t.after(() => useUiPreferences({}));
  for (const env of [{ WT_SESSION: "x" }, { TERM: "xterm-ghostty" }, { TERM_PROGRAM: "iTerm.app", TERM_PROGRAM_VERSION: "3.6.6" }, { TERM_PROGRAM: "WezTerm", TERM_PROGRAM_VERSION: "20250301-1-a" }]) assert.equal(showsTabProgress(env), true, JSON.stringify(env));
  for (const env of [{}, { TERM: "xterm-kitty" }, { WT_SESSION: "x", TMUX: "y" }, { TERM_PROGRAM: "iTerm.app", TERM_PROGRAM_VERSION: "3.5.14" }, { TERM_PROGRAM: "WezTerm", TERM_PROGRAM_VERSION: "20240203-110809-5046fc22" }]) assert.equal(showsTabProgress(env), false, JSON.stringify(env));
  const written: string[] = []; let clock = 0;
  const progress = new TabProgress(text => { written.push(text); }, {}, true, () => clock);
  progress.update({ busy: true }); assert.deepEqual(written, []);
  useUiPreferences({ tabProgress: "on" }); progress.update({ busy: true }); progress.update({ busy: true }); assert.deepEqual(written, ["\x1b]9;4;3;0\x1b\\"]);
  clock = 6000; progress.update({ busy: true }); assert.equal(written.length, 2);
  progress.clear(); progress.clear(); assert.equal(written.at(-1), "\x1b]9;4;0;0\x1b\\"); assert.equal(written.length, 3);
  useUiPreferences({ tabProgress: "off" }); progress.update({ busy: true }); assert.equal(written.length, 3);
});
