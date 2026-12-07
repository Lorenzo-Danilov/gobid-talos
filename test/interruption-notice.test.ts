import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSink } from "../src/tui/repl.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { interruptionNotice } from "../src/tui/interruption-notice.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { builtinNames } from "../src/tui/commands.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";

test("interruption is reported once per cancelled turn and preserves the draft", async () => {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async (_line, signal) => new Promise<void>((_resolve, reject) => {
      const theme = new Proxy({}, {get: () => (text: string) => text}) as TuiTheme;
      const sink = makeSink(theme, () => 100, process.cwd(), {}, input);
      sink({type: "text", delta: "Partial response"});
      signal.addEventListener("abort", () => { sink({type: "error", message: "interrotto"}); sink({type: "done"}); reject(new Error("aborted")); }, {once: true});
    }),
    onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; log: string[]; cols(): number; rows(): number; paint(): void };
  p.active = true; p.cols = () => 100; p.rows = () => 30; p.paint = () => {}; p.buffer = "draft"; p.cursor = 3;
  for (let turn = 1; turn <= 2; turn++) {
    input.submitExternal(`request ${turn}`);
    await new Promise(resolve => setImmediate(resolve));
    input.requestStop(); input.requestStop();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((plainText(p.log.join("\n")).match(/\/feedback/g) ?? []).length, turn);
    assert.doesNotMatch(plainText(p.log.join("\n")), /Errore: aborted|Error: aborted|Response interrupted|Risposta interrotta|send a new message|puoi inviare un nuovo/);
    assert.equal(p.buffer, "draft"); assert.equal(p.cursor, 3);
  }
  p.active = false;
  assert.ok(builtinNames().includes("feedback")); assert.equal(liveCommandAllowed("/feedback"), true);
});
test("interruption notice keeps the square marker and wraps on narrow terminals", () => {
  for (const width of [24, 50, 100]) {
    const notice = interruptionNotice(width);
    assert.match(notice, /■/); assert.match(notice, /\/feedback/);
    assert.ok(notice.split("\n").every(line => terminalWidth(line) < width));
  }
});
