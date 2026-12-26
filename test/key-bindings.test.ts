import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BottomInput } from "../src/tui/bottom-input.js";
import { BUILTIN_COMMANDS } from "../src/tui/commands.js";
import { composerHints } from "../src/tui/composer-hints.js";
import { actionKeys, DEFAULT_BINDINGS, KEY_ACTIONS, loadKeyBindings, resolveBindings, useKeyBindings, withKeys } from "../src/tui/key-bindings.js";
import { eventsOf, parseStrokes, strokeOf } from "../src/tui/key-strokes.js";
import { runKeysCommand } from "../src/tui/keys-command.js";
import { paletteOptions } from "../src/tui/palette-actions.js";

function field(t: TestContext, extra: object = {}) {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {}, ...extra });
  const probe = input as unknown as { active: boolean; render(): void; feed(text: string): void; buffer: string; cursor: number; ctrlCConfirmation: unknown };
  probe.active = true; probe.render = () => {};
  t.after(() => { probe.active = false; useKeyBindings(DEFAULT_BINDINGS); });
  return probe;
}

test("the original keys never clash and every sequence can be typed back", () => {
  assert.deepEqual(resolveBindings({}).issues, []);
  for (const action of KEY_ACTIONS) for (const keys of action.defaults) {
    assert.deepEqual(parseStrokes(keys), { keys }, keys);
    assert.equal(eventsOf(keys).map(event => strokeOf(event, event.text)).join(" "), keys);
  }
});

test("bad, reserved and shared keys are reported and the user's choice wins over an original one", () => {
  const { keys, issues } = resolveBindings({ find: "ctrl+c", undo: "escape", nothing: "alt+z", changes: "alt+z", agents: "alt+z", latest: "ctrl+shift+k", queue: "x", team: "alt+3", history: "ctrl+g", redo: "a b c" });
  assert.deepEqual(issues.map(issue => issue.kind === "keys" ? [issue.action, issue.problem] : issue.kind === "conflict" ? [issue.action, issue.other] : [issue.kind]), [
    ["find", "reserved"], ["undo", "reserved"], ["action"], ["agents", "changes"], ["latest", "ambiguous"], ["queue", "reserved"], ["team", "reserved"], ["redo", "long"], ["activity", "history"]]);
  assert.deepEqual(keys.get("activity"), []); assert.deepEqual(keys.get("find"), ["ctrl+f"]); assert.deepEqual(keys.get("changes"), ["alt+z"]);
  assert.equal(resolveBindings({ find: "ctrl+k ctrl+f" }).issues.length, 1);
});

test("a changed key runs the action, the old one stops and Ctrl+C always works", t => {
  const seen: string[] = [], probe = field(t, { onFind: () => seen.push("find"), onShowPlan: () => seen.push("plan"), onEditMessage: () => seen.push("editor") });
  useKeyBindings(resolveBindings({ find: ["f5", "alt+z"], activity: "ctrl+f", editor: "ctrl+x ctrl+s", undo: "alt+u" }));
  probe.feed("\x1b[15~"); probe.feed("\x1bz"); probe.feed("\x06"); probe.feed("\x07"); probe.feed("\x18\x13"); probe.feed("\x18\x05");
  assert.deepEqual(seen, ["find", "find", "plan", "editor"]);
  probe.feed("ciao"); probe.feed("\x1a"); assert.equal(probe.buffer, "ciao"); probe.feed("\x1bu"); assert.equal(probe.buffer, "");
  probe.feed("abc"); probe.feed("\x18"); probe.feed("d"); assert.equal(probe.buffer, "abcd");
  probe.feed("\x18"); probe.feed("\x03"); assert.ok(probe.ctrlCConfirmation);
});

test("hints, commands and palette show the chosen keys", t => {
  field(t);
  useKeyBindings(resolveBindings({ changes: "alt+g", agents: null, queue: "alt+o" }));
  assert.match(composerHints({ silver: s => s, dark: s => s }, 200), /Alt\+G/);
  assert.match(BUILTIN_COMMANDS.find(command => command.name === "queue")!.desc, /Alt\+O.*Alt\+T/);
  assert.doesNotMatch(BUILTIN_COMMANDS.find(command => command.name === "agents")!.desc, /Ctrl\+R/);
  assert.equal(paletteOptions().find(option => option.key === "action:changes")!.detail, "Alt+G");
  assert.equal(withKeys("Ctrl+Shift+V · Ctrl+O · Ctrl+Opt"), "Ctrl+Shift+V · Alt+G · Ctrl+Opt");
});

test("the command saves privately, refuses bad keys and restores the original ones", async t => {
  const folder = mkdtempSync(join(tmpdir(), "talos-keys-")), env = { TALOS_CONFIG_DIR: folder }, said: string[] = [];
  t.after(() => { useKeyBindings(DEFAULT_BINDINGS); rmSync(folder, { recursive: true, force: true }); });
  const run = (args: string) => runKeysCommand(args, { env, notify: text => { said.push(text); }, refresh: () => {} });
  await run("find alt+z"); assert.equal(actionKeys("find"), "Alt+Z");
  const file = join(folder, "keybindings.json");
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { bindings: { find: "alt+z" } });
  await run("find ctrl+c"); assert.equal(actionKeys("find"), "Alt+Z");
  await run("undo alt+z"); assert.equal(actionKeys("undo"), "Ctrl+Z"); assert.match(said.at(-1)!, /find/);
  await run("undo off"); assert.equal(actionKeys("undo"), "");
  await run("undo default"); assert.equal(actionKeys("undo"), "Ctrl+Z");
  await run("reset"); assert.equal(actionKeys("find"), "Ctrl+F");
  writeFileSync(file, "{"); assert.equal(loadKeyBindings(env).issues[0]!.kind, "file"); await run("find alt+z"); assert.equal(readFileSync(file, "utf8"), "{");
  assert.equal(loadKeyBindings({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }), DEFAULT_BINDINGS);
});
