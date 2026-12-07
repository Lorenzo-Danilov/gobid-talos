import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { Terminal } from "@xterm/headless";
import { BottomInput } from "../src/tui/bottom-input.js";
import { animatedWelcome } from "../src/tui/animated-welcome.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { plainText } from "../src/tui/terminal-text.js";

for (const windows of [false, true]) test(`animated viewport recovers geometry and resizes without ghosts, conpty=${windows}`, async t => {
  let columns = 90, rows = 30, output = "";
  const terminal = new Terminal({ cols: columns, rows, allowProposedApi: true,
    ...(windows ? { windowsPty: { backend: "conpty", buildNumber: 26100 } } as const : {}) });
  const original = stdout.write;
  stdout.write = ((chunk: unknown) => { output += String(chunk); return true; }) as typeof stdout.write;
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const ui = new BottomInput({ promptText: () => "> ", placeholder: () => "PROMPT-UNIQUE", composerPadding: () => true,
    footerLines: () => ["MODEL-UNIQUE"], headerLines: () => ["HEADER-UNIQUE"], hint: () => "", completion: () => null,
    welcomeLines: (width, height, frame) => animatedWelcome(width, height, frame, theme), onSubmit: async () => {}, onQuit: () => {} });
  const probe = ui as unknown as { active: boolean; paintedRows: readonly string[]; welcomeFrame: number;
    cols(): number; rows(): number; queueResizeRender(): void; feed(text: string): void };
  probe.active = true; probe.cols = () => columns; probe.rows = () => rows;
  t.after(() => { ui.requestQuit(); stdout.write = original; terminal.dispose(); });
  const flush = async () => { const data = output; output = ""; if (data) await new Promise<void>(resolve => terminal.write(data, resolve)); return data; };
  const check = () => {
    const actual = Array.from({ length: rows }, (_, i) => terminal.buffer.active.getLine(i)!.translateToString(true).trimEnd());
    assert.deepEqual(actual, probe.paintedRows.map(line => plainText(line).trimEnd()));
    for (const text of ["HEADER-UNIQUE", "PROMPT-UNIQUE", "MODEL-UNIQUE", "GOBIDGROUP TALOS"]) assert.equal(actual.filter(line => line.includes(text)).length, 1, text);
  };
  ui.refresh(); const firstFrame = await flush(); assert.match(firstFrame, /\x1b\[2 q/); check();
  await new Promise<void>(resolve => terminal.write("\x1b[6;18r\x1b[?6h", resolve));
  probe.queueResizeRender(); await new Promise(resolve => setTimeout(resolve, 100)); await flush(); check();
  for (const [width, height] of [[170, 45], [80, 24], [240, 42], [100, 16], [90, 30]]) {
    columns = width!; rows = height!; terminal.resize(columns, rows);
    probe.queueResizeRender(); probe.welcomeFrame += 10; ui.refresh();
    await new Promise(resolve => setTimeout(resolve, 100)); await flush(); check();
    probe.welcomeFrame += 1; ui.refresh(); await flush(); check();
  }
  let lineFeeds = 0;
  const observer = terminal.onLineFeed(() => { lineFeeds++; });
  terminal.resize(42, 12);
  for (let frame = 0; frame < 20; frame++) { probe.welcomeFrame++; ui.refresh(); await flush(); }
  observer.dispose();
  assert.equal(lineFeeds, 0, "stale terminal dimensions must never scroll animation rows");
  terminal.resize(columns, rows);
  probe.queueResizeRender(); await new Promise(resolve => setTimeout(resolve, 100)); await flush(); check();
  probe.welcomeFrame = 9;
  await new Promise<void>(resolve => terminal.write("\x1b[2J\x1b[H", resolve));
  await new Promise(resolve => setTimeout(resolve, 150)); await flush(); check();
  probe.feed("\x1b["); probe.feed("O");
  await flush();
  probe.welcomeFrame += 5; ui.refresh();
  assert.notEqual(output, "", "visible windows keep updating without keyboard focus");
  await flush(); check();
  await new Promise<void>(resolve => terminal.write("\x1b[1;1HFOCUS-GHOST", resolve));
  probe.feed("\x1b["); probe.feed("I");
  await new Promise(resolve => setTimeout(resolve, 100)); await flush(); check();
  await new Promise<void>(resolve => terminal.write("\x1b[1;1HEXTERNAL-GHOST", resolve));
  probe.feed("\x0c"); await flush(); check();
});
