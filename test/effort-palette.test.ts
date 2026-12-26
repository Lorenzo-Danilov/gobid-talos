import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Harness } from "../src/core/bootstrap.js";
import { globalConfigPath } from "../src/core/global-config-file.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { cycleEffort, nextEffort } from "../src/tui/effort-cycle.js";
import { PALETTE_ACTIONS, paletteOptions, paletteShortcut } from "../src/tui/palette-actions.js";
import type { InputControl } from "../src/tui/repl.js";

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test("the next effort follows the levels of the model and starts over", () => {
  assert.equal(nextEffort(["", "low", "high"], ""), "low");
  assert.equal(nextEffort(["", "low", "high"], "high"), "");
  assert.equal(nextEffort(["", "low"], "max"), "");
  assert.equal(nextEffort([""], ""), undefined);
});

test("the shortcut saves the level, refuses during a turn and explains models without levels", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-effort-")), notices: string[] = [];
  const harness = { env: { TALOS_CONFIG_DIR: dir, TALOS_MODELS_DEV: "0" }, config: { model: "anthropic/claude-opus-5", effort: "" },
    providers: { resolve: () => undefined }, session: { history: () => [] } } as unknown as Harness;
  const ctl = { setRoomStatus: (text: string) => { notices.push(text); } } as unknown as InputControl;
  cycleEffort(harness, ctl, true);
  assert.equal(harness.config.effort, "");
  cycleEffort(harness, ctl, false);
  assert.equal(harness.config.effort, "low");
  assert.match(readFileSync(globalConfigPath(harness.env)!, "utf8"), /"effort": "low"/);
  harness.config = { ...harness.config, model: "ollama/locale" };
  cycleEffort(harness, ctl, false);
  assert.equal(harness.config.effort, "low");
  assert.equal(notices.length, 3);
});

function composer() {
  const lines: string[] = [], calls: string[] = [];
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onQuit() {},
    onCycleEffort: busy => { calls.push(`effort:${busy}`); }, onCycleMode: () => { calls.push("mode"); }, onShowPlan: () => { calls.push("plan"); },
    onSubmit: async line => { lines.push(line); } });
  const p = ui as unknown as { active: boolean; buffer: string; running: boolean; render(): void; feed(s: string): void };
  p.active = true; p.render = () => {};
  return { ui, p, lines, calls, close: () => { ui.setStatus(null); p.active = false; } };
}

test("Alt+E reaches the effort and Ctrl+P opens the palette without touching draft and history", async () => {
  const f = composer();
  try {
    f.p.feed("bozza"); f.p.feed("\x1be"); f.p.feed("\x10");
    await tick();
    assert.deepEqual(f.calls, ["effort:false"]);
    assert.deepEqual(f.lines, ["/commands "]);
    assert.equal(f.p.buffer, "bozza");
    f.p.feed("\x15"); f.p.feed("\x1b[A");
    assert.equal(f.p.buffer, "", "the palette is not in the history");
  } finally { f.close(); }
});

test("an action chosen in the palette waits for the panel to leave the screen", async () => {
  const f = composer();
  try {
    f.ui.setOverlay(["tavolozza"]);
    f.ui.pressShortcut(paletteShortcut("action:effort")!);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(f.calls, []);
    f.ui.setOverlay(null);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(f.calls, ["effort:false"]);
  } finally { f.close(); }
});

test("palette actions press existing shortcuts", async () => {
  const f = composer();
  try {
    assert.equal(paletteOptions().length, PALETTE_ACTIONS.length);
    for (const id of ["activity", "permissions", "effort"]) f.ui.pressShortcut(paletteShortcut("action:" + id)!);
    await tick();
    assert.deepEqual(f.calls, ["plan", "mode", "effort:false"]);
    assert.equal(paletteShortcut("help"), undefined);
  } finally { f.close(); }
});
