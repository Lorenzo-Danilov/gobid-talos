import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BackgroundManager } from "../src/core/background.js";
import { runShellLine } from "../src/tui/shell-mode.js";
import { commandHeader } from "../src/tui/command-transcript.js";
import { Session } from "../src/core/session.js";
import { plainText } from "../src/tui/terminal-text.js";

const theme = new Proxy({}, { get: (_, key) => key === "bold" ? (s: string) => "\x1b[1m" + s + "\x1b[0m" : (s: string) => `<${String(key)}>${s}</>` }) as never;
const glyph = { running: "<yellow>◇</>", success: "<green>●</>", failure: "<red>×</>" };

async function run(command: string) {
  const states: string[] = [];
  const log: string[] = [""];
  const ctl = { write: (t: string) => { const parts = t.split("\n"); log[log.length - 1] += parts[0]; log.push(...parts.slice(1)); },
    setStatus: () => {}, logLength: () => log.length - 1, setLogLine: (i: number, t: string) => { log[i] = t; } };
  const dir = mkdtempSync(join(tmpdir(), "talos-shell-row-"));
  const original = ctl.write;
  ctl.write = t => { original(t); if (/<(?:yellow|green|red)>/.test(t)) states.push(t); };
  await runShellLine({ shell: { prefix: "!", command }, ctl, theme, columns: () => 60, session: Session.create(join(dir, "s"), "t"),
    config: { cwd: dir }, signal: new AbortController().signal });
  return { log, first: states[0]! };
}

test("the shell command row shows ◇ while running, then ● on success, without a background", { skip: process.platform === "win32" }, async () => {
  const { log, first } = await run("echo ok");
  assert.ok(first.includes(glyph.running));
  const row = log.find(line => plainText(line).includes("echo ok"))!;
  assert.ok(row.includes(glyph.success)); assert.ok(!row.includes(glyph.running));
  assert.doesNotMatch(row, /\x1b\[48;/);
});

test("the shell command row shows a red × when the command fails", { skip: process.platform === "win32" }, async () => {
  const { log } = await run("exit 3");
  const row = log.find(line => plainText(line).includes("exit 3"))!;
  assert.ok(row.includes(glyph.failure));
});

test("rows above the latest request lose their bold, the text stays the same", async () => {
  const { ageCommandRow, commandRow } = await import("../src/tui/shell-mode.js");
  const ok = commandRow("Bash cd x", "success", 40, theme);
  assert.match(ok, /\x1b\[1mBash/);
  assert.doesNotMatch(ageCommandRow(ok), /\x1b\[1m/);
  assert.equal(plainText(ageCommandRow(ok)), plainText(ok));
});

test("agent command cards use the same state glyphs: ◇ running or in background, ● done, × failed or stopped", () => {
  const row = (state: "running" | "background" | "ok" | "error" | "stopped") => commandHeader("Bash  make deploy", state, theme, 80);
  assert.ok(row("running").includes(glyph.running)); assert.ok(row("background").includes(glyph.running));
  assert.ok(row("ok").includes(glyph.success));
  assert.ok(row("error").includes(glyph.failure)); assert.ok(row("stopped").includes(glyph.failure));
  assert.match(plainText(row("ok")), /make deploy/);
});

test("a command moved to background is one row: command and receipt side by side", async () => {
  const { backgroundNote } = await import("../src/tui/command-transcript.js");
  const receipt = 'comando in background [shell12]: sleep 30\nContinua a girare. Limite background: 1800s. Quando termina, leggi l\'output con bash_output id="shell12"; interrompilo con process_stop id="shell12".';
  const note = backgroundNote(receipt, false)!;
  assert.match(note, /limit/); assert.doesNotMatch(note, /shell12|\n/);
  const row = plainText(commandHeader("Bash  sleep 30", "background", theme, 120, note));
  assert.match(row, /limit.*sleep 30/);
  assert.equal(backgroundNote("done", false), undefined); assert.equal(backgroundNote(receipt, true), undefined);
});

test("a command written with !! is shown with its mark and never reaches the background list the model reads", { skip: process.platform === "win32" }, async () => {
  const manager = new BackgroundManager(), dir = mkdtempSync(join(tmpdir(), "talos-shell-silent-")), written: string[] = [], status: (string | null)[] = [];
  const session = Session.create(join(dir, "s"), "t");
  const result = await runShellLine({ shell: { prefix: "!", command: "echo privato", silent: true }, theme, columns: () => 60, session, config: { cwd: dir }, signal: new AbortController().signal, manager,
    ctl: { write: text => { written.push(text); }, setStatus: label => { status.push(label); } } });
  assert.equal(result!.stdout.trim(), "privato"); assert.match(written.join(""), /!!/); assert.match(written.join(""), /privato/);
  assert.equal(manager.snapshots(session.id).length, 0); assert.equal(session.history().length, 0); assert.doesNotMatch(status[0]!, /Ctrl\+B/);
});
