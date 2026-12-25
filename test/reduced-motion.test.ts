import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, type PiConfig } from "../src/core/config.js";
import { globalConfigPath } from "../src/core/global-config-file.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { changeMotion } from "../src/tui/interface-settings.js";
import { detectReducedMotion, motionStep, parseMotion, reducedMotion, setReducedMotion, type MotionProbe } from "../src/tui/reduced-motion.js";
import type { InputControl } from "../src/tui/repl.js";
import { plainText } from "../src/tui/terminal-text.js";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("the manual choice wins and system follows the desktop", () => {
  try {
    setReducedMotion({ setting: "system", system: false }); assert.equal(reducedMotion(), false);
    setReducedMotion({ system: true }); assert.equal(reducedMotion(), true);
    setReducedMotion({ setting: "off" }); assert.equal(motionStep(), 1);
    setReducedMotion({ setting: "on", system: false }); assert.equal(motionStep(), 0);
    assert.equal(parseMotion(" ON "), "on"); assert.equal(parseMotion("forse"), undefined);
  } finally { setReducedMotion({ setting: "system", system: false }); }
});

test("each system is asked in its own way and failures keep animations", async () => {
  const says = (text: string): MotionProbe => async () => text;
  const mask = (value: string) => says(["HKEY_CURRENT_USER", "    UserPreferencesMask    REG_BINARY    " + value, ""].join("\r\n"));
  assert.equal(await detectReducedMotion({}, "win32", mask("9E1E078012000000")), false);
  assert.equal(await detectReducedMotion({}, "win32", mask("9012038010000000")), true);
  assert.equal(await detectReducedMotion({ WSL_DISTRO_NAME: "x" }, "linux", mask("9012038010000000")), true);
  assert.equal(await detectReducedMotion({}, "darwin", says("1\n")), true);
  assert.equal(await detectReducedMotion({}, "linux", says("false\n")), true);
  assert.equal(await detectReducedMotion({}, "linux", says("true\n")), false);
  assert.equal(await detectReducedMotion({ SSH_TTY: "/dev/pts/1" }, "linux", says("false")), false);
  assert.equal(await detectReducedMotion({}, "linux", async () => { throw new Error("assente"); }), false);
});

async function statusFrames(setting: "on" | "off"): Promise<{ readonly rows: ReadonlySet<string>; readonly frames: number; readonly seconds: ReadonlySet<string> }> {
  setReducedMotion({ setting });
  const rows = new Set<string>(), seconds = new Set<string>();
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {},
    statusSpinner: frame => String.fromCodePoint(0x2801 + frame % 50) });
  const p = ui as unknown as { active: boolean; alternateScreen: boolean; frame: number; running: boolean; startedAt: number;
    cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 24; p.running = true; p.startedAt = Date.now() - 800;
  p.paint = painted => { const text = painted.map(plainText).join("\n"); for (const [time] of text.matchAll(/\b\d+s\b/g)) seconds.add(time); rows.add(text.replace(/\b\d+s\b/g, "").replace(/\s+/g, " ")); };
  ui.setStatus("Lavoro");
  try { await wait(1300); return { rows: new Set(rows), frames: p.frame, seconds }; }
  finally { p.running = false; ui.setStatus(null); p.active = false; setReducedMotion({ setting: "system", system: false }); }
}

test("reduced motion stops frames while the elapsed time keeps moving", async () => {
  const still = await statusFrames("on"), moving = await statusFrames("off");
  assert.equal(still.frames, 0); assert.equal(still.rows.size, 1);
  assert.ok(still.seconds.size > 1, [...still.seconds].join());
  assert.ok(moving.frames > 3 && moving.rows.size > 3);
});

test("the command saves the choice, the configuration reads it back and wrong values change nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-motion-")), env = { TALOS_CONFIG_DIR: dir }, notices: string[] = [];
  const ctl = { setRoomStatus: (text: string) => { notices.push(text); } } as unknown as InputControl;
  const config = { ui: {} } as PiConfig;
  try {
    assert.equal(changeMotion(config, env, "on", ctl).ui.reducedMotion, "on");
    assert.equal(reducedMotion(), true);
    assert.equal(JSON.parse(readFileSync(globalConfigPath(env)!, "utf8")).ui.reducedMotion, "on");
    assert.equal(changeMotion(config, env, "veloce", ctl), config);
    assert.equal(notices.length, 2);
  } finally { setReducedMotion({ setting: "system", system: false }); }
});
