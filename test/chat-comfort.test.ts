import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { DEFAULT_UI } from "../src/core/config.js";
import type { AgentEvent } from "../src/core/types.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import { copiedCode } from "../src/tui/code-copy.js";
import { interruptionNotice } from "../src/tui/interruption-notice.js";
import { renderLinkButtons } from "../src/tui/link-button.js";
import { LiveCommandOutput } from "../src/tui/live-command-output.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { selectOption } from "../src/tui/selector.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { TurnSummary } from "../src/tui/turn-summary.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function chat(command = "npm test") {
  const review = new ReviewStore(); review.begin("test");
  let tasks = [{ id: "shell", command }];
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {}, foregroundProcesses: () => tasks });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; buffer: string; scrollOffset: number; paintedRows: readonly string[]; cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void; feed(text: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 24; p.paint = rows => { p.paintedRows = rows; };
  const sink = makeSink(theme, () => 80, process.cwd(), {}, input);
  const rows = () => { p.render(); return p.paintedRows.map(row => plainText(row).trimEnd()); };
  return { input, p, rows, send: (event: unknown) => { review.record(event as AgentEvent); sink(event as AgentEvent); }, stopProcess: () => { tasks = []; },
    close: () => { sink.close(); input.setStatus(null); p.active = false; } };
}

test("live output keeps the last rows, resolves progress bars and stays bounded", () => {
  const output = new LiveCommandOutput(1000);
  output.append("uno\ndue\n\n\x1b[32mtre\x1b[0m\n10%\r50%\r90%");
  assert.deepEqual(output.rows(), ["due", "tre", "90%"]);
  output.append("\r100%\r\nfi"); output.append("ne");
  assert.deepEqual(output.rows(2), ["100%", "fine"]);
  output.append("x".repeat(50_000));
  assert.ok(output.rows()[0]!.length <= 8000);
  assert.equal(output.elapsed(4000), 3000);
});

test("a running command shows its last output, which leaves when the command ends", () => {
  const f = chat();
  try {
    f.send({ type: "tool_call", call: { type: "tool_call", id: "c", name: "bash", input: { command: "npm test" } } });
    f.send({ type: "tool_output", callId: "c", chunk: "primo\nsecondo\nterzo\n" + "largo ".repeat(40) + "\n" });
    const live = f.rows();
    assert.ok(live.includes(" │  terzo"), live.join("\n"));
    assert.ok(!live.some(row => /primo/.test(row)));
    assert.ok(live.every(row => terminalWidth(row) <= 80));
    f.stopProcess();
    f.send({ type: "tool_result", result: { type: "tool_result", callId: "c", output: "esito" } });
    assert.ok(!f.rows().some(row => /terzo/.test(row)));
  } finally { f.close(); }
});

test("a long one-line command leaves no leftover row above its live output", () => {
  const command = "for i in 1 2 3 4 5 6; do echo \"test $i superato\"; sleep 1; done; node manca.js";
  const f = chat(command);
  try {
    f.send({ type: "tool_call", call: { type: "tool_call", id: "c", name: "bash", input: { command } } });
    f.send({ type: "tool_output", callId: "c", chunk: "test 1 superato\n" });
    const rows = f.rows(), header = rows.findIndex(row => /Esegue manca\.js/.test(row));
    assert.equal(rows[header + 1], " │  test 1 superato", rows.join("\n"));
  } finally { f.close(); }
});

test("Alt+up and Alt+down move between the user's own requests", () => {
  const f = chat();
  try {
    for (const name of ["prima", "seconda", "terza"]) {
      f.input.write(renderUserMessage("richiesta " + name, theme, 80));
      f.input.write(Array.from({ length: 40 }, (_, index) => ` ${name} riga ${index}`).join("\n") + "\n");
    }
    f.rows();
    const top = () => f.rows().find(row => row.trim());
    f.p.feed("\x1b[1;3A"); assert.match(top()!, /› richiesta terza/);
    f.p.feed("\x1b[1;3A"); assert.match(top()!, /› richiesta seconda/);
    f.p.feed("\x1b[1;3A"); assert.match(top()!, /› richiesta prima/);
    f.p.feed("\x1b[1;3A"); assert.match(top()!, /› richiesta prima/);
    f.p.feed("\x1b[1;3B"); assert.match(top()!, /› richiesta seconda/);
    f.p.feed("\x1b[1;3B"); f.p.feed("\x1b[1;3B");
    f.rows(); assert.equal(f.p.scrollOffset, 0);
    assert.equal(f.p.buffer, "");
  } finally { f.close(); }
});

function terminal(t: TestContext) {
  const restorers: (() => void)[] = [];
  const set = (object: object, key: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(object, key);
    restorers.push(() => { if (old) Object.defineProperty(object, key, old); else Reflect.deleteProperty(object, key); });
    Object.defineProperty(object, key, { configurable: true, writable: true, value });
  };
  set(stdin, "isTTY", true); set(stdout, "isTTY", true); set(stdout, "rows", 24);
  set(stdin, "setRawMode", () => stdin); set(stdout, "write", () => true);
  t.after(() => { for (const restore of restorers.reverse()) restore(); });
}

test("a number answers the permission, never by typing ahead and never enabling bypass alone", async t => {
  terminal(t);
  const ask = () => {
    let settled = false;
    const controller = new AbortController();
    const chosen = selectOption<string>({ title: "Allow: bash", hint: "ls", permission: true, signal: controller.signal, theme, terminalColumns: () => 100,
      options: [{ key: "yes", label: "Yes", detail: "", value: "yes" }, { key: "bypass", label: "Bypass", detail: "", value: "bypass", enterOnly: true }, { key: "no", label: "No", detail: "", value: "no" }],
      ctl: { pause() {}, resume() {}, write() {}, setOverlay() {} } as never });
    void chosen.then(() => { settled = true; });
    return { chosen, isSettled: () => settled, stop: () => controller.abort() };
  };
  const early = ask();
  stdin.emit("data", "1"); await pause(30);
  assert.equal(early.isSettled(), false, "a key typed before the panel is readable is ignored");
  await pause(500);
  stdin.emit("data", "9"); stdin.emit("data", "2"); await pause(30);
  assert.equal(early.isSettled(), false, "bypass is only highlighted");
  stdin.emit("data", "\r");
  assert.equal((await early.chosen)?.value, "bypass");
  const second = ask();
  await pause(500);
  stdin.emit("data", "3");
  assert.equal((await second.chosen)?.value, "no");
});

test("the turn summary copies the whole answer when there is room", () => {
  let now = 0;
  const summary = new TurnSummary(() => now);
  summary.start(); summary.command(); summary.answer("# Titolo\n\nTesto"); now = 3000;
  const row = summary.render(theme, 80);
  assert.match(plainText(row), /^ ✓ Finito in 3s · 1 comando {2}\[ copia risposta \]$/);
  assert.equal(copiedCode(renderLinkButtons([row]).links.at(-1)!.href), "# Titolo\n\nTesto");
  assert.doesNotMatch(plainText(summary.render(theme, 34)), /copia/);
  summary.change("a.ts", 1, 0);
  assert.deepEqual(renderLinkButtons([summary.render(theme, 100)]).links.length, 2);
});

test("an interruption offers to continue with one click", () => {
  const f = chat();
  try {
    f.input.write(interruptionNotice(80));
    const row = f.rows().findIndex(line => /\[ Continua \]/.test(line)) + 1;
    assert.ok(row > 0);
    const column = f.rows()[row - 1]!.indexOf("Continua") + 1;
    f.p.feed(`\x1b[<0;${column};${row}M`);
    assert.equal(f.p.buffer, "Continua da dove eri rimasto");
  } finally { f.close(); }
});
