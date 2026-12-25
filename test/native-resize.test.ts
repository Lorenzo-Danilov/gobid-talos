import { test } from "node:test";
import assert from "node:assert/strict";
import { Terminal } from "@xterm/headless";
import { NativeScrollback } from "../src/tui/native-scrollback.js";
import { stdout } from "node:process";
import { BottomInput } from "../src/tui/bottom-input.js";
import { buildTerminalStartup } from "../src/tui/startup.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { permissionModeLabel } from "../src/tui/status-line.js";

for (const windows of [false, true]) for (const minimum of [1, 2, 3, 6]) {
  test(`repeated resize with a live status, minimum height ${minimum}, windows=${windows}`, async t => {
    const term = new Terminal({ cols: 100, rows: 30, scrollback: 10000, allowProposedApi: true,
      ...(windows ? { windowsPty: { backend: "conpty", buildNumber: 26100 } } as const : {}) });
    t.after(() => term.dispose());
    const write = (text: string) => text ? new Promise<void>(resolve => term.write(text, resolve)) : Promise.resolve();
    const renderer = new NativeScrollback();
    const log = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, text: `CHAT-${i + 1}` }));
    const input = (frame: number) => ({ lines: [`SPINNER-${frame}`.padEnd(96), "PROMPT draft".padEnd(96), "MODEL"], cursorRow: 1, cursorCol: 13 });
    await write(renderer.render(log, input(0), 100, 30));
    let frame = 0;
    for (const [cols, rows] of [[42, 18], [80, minimum], [35, 12], [100, 30], [42, 18], [80, minimum], [100, 30]]) {
      term.resize(cols!, rows!);
      for (let i = 0; i < 3; i++) await write(renderer.render(log, input(++frame), cols!, rows!));
    }
    const lines = Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i)!.translateToString(true));
    for (const entry of log) assert.equal(lines.filter(line => line === entry.text).length, 1, entry.text);
    assert.equal(lines.filter(line => line.startsWith("SPINNER-")).length, 1, lines.join("\n"));
    assert.equal(lines.filter(line => line.startsWith("PROMPT")).length, 1, lines.join("\n"));
    assert.equal(lines.filter(line => line === "MODEL").length, 1);
    assert.equal(term.buffer.active.getLine(term.buffer.active.baseY + term.buffer.active.cursorY)!.translateToString(true).trim(), "PROMPT draft");
  });
}

test("resize bursts return to the original size without replaying transient rows or losing trimmed history", async t => {
  const term = new Terminal({ cols: 80, rows: 24, scrollback: 10000, allowProposedApi: true });
  t.after(() => term.dispose());
  const writes: string[] = [];
  const original = stdout.write;
  stdout.write = ((chunk: unknown) => { writes.push(String(chunk)); return true; }) as typeof stdout.write;
  t.after(() => { stdout.write = original; });
  const ui = new BottomInput({ nativeScroll: true, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = ui as unknown as { active: boolean; cols(): number; rows(): number; queueResizeRender(): void; feed(text: string): void };
  probe.active = true; probe.cols = () => 80; probe.rows = () => 24;
  t.after(() => ui.requestQuit());
  const flush = async () => {
    const data = writes.splice(0).join("");
    if (data) await new Promise<void>(resolve => term.write(data, resolve));
    return data;
  };
  ui.write(Array.from({ length: 5100 }, (_, i) => `HISTORY-${i}`).join("\n"));
  probe.feed("bozza");
  await flush();
  assert.equal(ui.logLength(), 5000);
  for (const [cols, rows] of [[35, 3], [120, 30], [28, 1], [80, 24]]) {
    term.resize(cols!, rows!);
    probe.cols = () => cols!; probe.rows = () => rows!;
    probe.queueResizeRender();
    ui.refresh();
    assert.equal(writes.length, 0, "intermediate sizes and spinner ticks must not paint");
  }
  probe.feed(" conservata");
  await new Promise(resolve => setTimeout(resolve, 110));
  const output = await flush();
  assert.equal((output.match(/\x1b\[3J/g) ?? []).length, 1, "one reconstruction per burst, even at the original size");
  const lines = Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i)!.translateToString(true));
  assert.equal(lines.filter(line => line.startsWith("HISTORY-")).length, 5100);
  assert.equal(lines.filter(line => line.includes("bozza conservata")).length, 1);
  const cursorLine = term.buffer.active.getLine(term.buffer.active.baseY + term.buffer.active.cursorY)!.translateToString(true);
  assert.match(cursorLine, /bozza conservata/);
});

test("startup permissions follow Shift+Tab and temporary feedback appears below the composer", async t => {
  const term = new Terminal({ cols: 90, rows: 30, scrollback: 1000, allowProposedApi: true });
  t.after(() => term.dispose());
  const original = stdout.write;
  let output = "";
  stdout.write = ((chunk: unknown) => { output += String(chunk); return true; }) as typeof stdout.write;
  t.after(() => { stdout.write = original; });
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const modes = ["auto", "normal", "acceptEdits"] as const;
  let mode = 0;
  const ui = new BottomInput({ nativeScroll: true, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    startupLines: () => buildTerminalStartup({ model: "provider/test", cwd: "/workspace", width: 90, permissions: modes[mode]! }, theme),
    onCycleMode: () => { mode = (mode + 1) % modes.length; ui.setRoomStatus(`Permessi: ${permissionModeLabel(modes[mode])}`, "done"); },
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = ui as unknown as { active: boolean; cols(): number; rows(): number; feed(text: string): void };
  probe.active = true; probe.cols = () => 90; probe.rows = () => 30;
  t.after(() => ui.requestQuit());
  const flush = async () => { const text = output; output = ""; if (text) await new Promise<void>(resolve => term.write(text, resolve)); };
  ui.write("WELCOME"); probe.feed("bozza"); await flush();
  for (let i = 0; i < 3; i++) {
    probe.feed("\x1b[Z"); await flush();
    const lines = Array.from({ length: term.buffer.active.length }, (_, row) => term.buffer.active.getLine(row)!.translateToString(true));
    const permissionRows = lines.filter(line => /│\s+Permessi\s+/.test(line));
    assert.equal(permissionRows.length, 1);
    assert.ok(permissionRows[0]!.includes(permissionModeLabel(modes[mode])));
    const promptRow = lines.findIndex(line => line.includes("bozza"));
    assert.equal(lines[promptRow + 1]!.trim(), `Permessi: ${permissionModeLabel(modes[mode])}`);
    assert.equal(lines.filter(line => line === "WELCOME").length, 1);
  }
  await new Promise(resolve => setTimeout(resolve, 3050));
  await flush();
  const lines = Array.from({ length: term.buffer.active.length }, (_, row) => term.buffer.active.getLine(row)!.translateToString(true));
  assert.equal(lines.some(line => line.includes("Permessi:")), false);
  assert.equal(lines.filter(line => line.includes("bozza")).length, 1);
});
