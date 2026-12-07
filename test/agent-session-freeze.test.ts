import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { Terminal } from "@xterm/headless";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { makeSink } from "../src/tui/repl.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import type { AgentSessionsScreen } from "../src/tui/agent-sessions-screen.js";

interface Probe {
  active: boolean;
  running: boolean;
  runAbort?: AbortController;
  buffer: string;
  cursor: number;
  agentSessions: AgentSessionsScreen;
  screen: unknown;
  render(): void;
  feed(text: string, flushEscape?: boolean): void;
  cols(): number;
  rows(): number;
}
function fixture(t: TestContext, onSessionStop?: () => { ok: boolean }) {
  const review = new ReviewStore();
  const ui = new BottomInput({ review, onSessionStop, promptText: () => "> ", footerLines: () => [],
    completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const p = ui as unknown as Probe;
  p.cols = () => 100; p.rows = () => 24;
  let output = "";
  const write = stdout.write;
  stdout.write = ((chunk: unknown) => { output += String(chunk); return true; }) as typeof stdout.write;
  const overrides: [object, PropertyKey, unknown][] = [
    [BottomInput, "supported", () => true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin],
  ];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  void ui.start();
  const terminal = new Terminal({ cols: 100, rows: 24, scrollback: 5000, allowProposedApi: true });
  t.after(() => {
    ui.requestQuit();
    review.sessions.conversations.reset();
    overrides.forEach(([target, key], i) => {
      if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key);
    });
    stdout.write = write;
    terminal.dispose();
  });
  const spawn = (id: string) => review.sessions.record({ type: "kingdom", phase: "session", kingdomId: "team",
    sessionId: id, slug: id, state: "spawned", at: Date.now(), goal: `TASK-${id}` });
  const text = (id: string, delta: string) => review.recordActor(id, { type: "text", delta });
  const flush = async () => { const chunk = output; output = ""; await new Promise<void>(resolve => terminal.write(chunk, resolve)); };
  const visible = () => Array.from({ length: terminal.rows }, (_, i) => terminal.buffer.active.getLine(i)?.translateToString(true) ?? "").join("\n");
  return { ui, p, review, spawn, text, terminal, flush, visible };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 60));

test("worker switches coalesce streamed events while keys, latest text and main history remain live", async t => {
  const { ui, p, spawn, text, review, terminal, flush, visible } = fixture(t);
  ui.write("MAIN-HISTORY\n");
  spawn("one"); spawn("two");
  p.buffer = "draft to main"; p.cursor = p.buffer.length;
  p.feed("\x1ba\x1b[B\r");
  let renders = 0;
  const render = p.agentSessions.conversation.bind(p.agentSessions);
  p.agentSessions.conversation = (w, h) => { renders++; return render(w, h); };
  for (let turn = 0; turn < 3; turn++) {
    const before = renders;
    for (let i = 0; i < 100; i++) {
      text("one", `one-${turn}-${i} `); text("two", `two-${turn}-${i} `);
    }
    assert.equal(renders, before, "worker events must not synchronously repaint the viewport");
    let heartbeat = false;
    setTimeout(() => { heartbeat = true; }, 0);
    p.feed(turn % 2 === 0 ? "\x1b[B\r" : "\x1b[A\r");
    assert.equal(p.agentSessions.activeId, turn % 2 === 0 ? "two" : "one");
    await settle(); await flush();
    assert.ok(heartbeat, "the event loop must remain available for input and timers");
    assert.match(visible(), new RegExp(`${turn % 2 === 0 ? "two" : "one"}-${turn}-99`));
    assert.equal(terminal.buffer.active.type, "alternate");
  }
  ui.write("MAIN-WHILE-VIEWING\n");
  review.sessions.record({ type: "kingdom", phase: "session", kingdomId: "team", sessionId: "two", slug: "two", state: "despawned", at: Date.now() });
  await settle(); await flush();
  assert.equal(p.agentSessions.activeId, "main");
  assert.equal(terminal.buffer.active.type, "alternate");
  assert.equal(p.buffer, "draft to main");
  const history = Array.from({ length: terminal.buffer.active.length }, (_, i) => terminal.buffer.active.getLine(i)?.translateToString(true) ?? "").join("\n");
  assert.match(history, /MAIN-HISTORY/); assert.match(history, /MAIN-WHILE-VIEWING/);
});

test("Ctrl+C in a worker view reaches the normal two-press stop and exposes its confirmation", async t => {
  let stopped = false;
  const { p, spawn, text, flush, visible } = fixture(t, () => { stopped = true; return { ok: true }; });
  spawn("one"); spawn("two"); text("two", "SECOND-WORKER");
  p.feed("\x1b[B\r\x1b[B\r");
  p.running = true;
  p.runAbort = new AbortController();
  p.feed("\x03");
  assert.equal(p.runAbort.signal.aborted, false);
  await flush();
  assert.match(visible(), /Ctrl\+C/);
  p.feed("\x03");
  assert.equal(stopped, true, "worker screen must not swallow stop");
  assert.equal(p.runAbort.signal.aborted, false, "worker stop must not abort main");
});

test("scheduled worker frames publish the latest tail without a key and stop on quit", async t => {
  const { ui, p, spawn, text, flush, visible } = fixture(t);
  spawn("one"); spawn("two");
  p.feed("\x1b[B\r\x1b[B\r");
  let renders = 0;
  const render = p.agentSessions.conversation.bind(p.agentSessions);
  p.agentSessions.conversation = (w, h) => { renders++; return render(w, h); };
  for (let i = 0; i < 100; i++) text("two", `token-${i} `);
  assert.equal(renders, 0);
  await settle(); await flush();
  assert.equal(renders, 1, "one frame publishes the whole burst");
  assert.match(visible(), /token-99/);
  text("two", " pending at quit");
  ui.requestQuit();
  const stopped = renders;
  await settle();
  assert.equal(renders, stopped, "quit cancels queued frames and removes the subscription");
  text("two", " after quit");
  await settle();
  assert.equal(renders, stopped);
});

test("large worker history remains scrollable and reflows across repeated switches", async t => {
  const { p, spawn, text, review, terminal, flush, visible } = fixture(t);
  spawn("one"); spawn("two");
  for (const id of ["one", "two"]) {
    for (let i = 0; i < 5; i++) review.sessions.record({ type: "tool_result", result: {
      type: "tool_result", callId: `${id}-${i}`, output: `${id} accenti à e codice 漢字 `.repeat(400),
    } }, Date.now(), id);
    text(id, `TAIL-${id}`);
  }
  p.feed("\x1b[B\r");
  for (const [cols, id] of [[44, "two"], [100, "one"], [60, "two"]] as const) {
    terminal.resize(cols, 24); p.cols = () => cols;
    p.feed(id === "two" ? "\x1ba\x1b[B\r" : "\x1ba\x1b[A\r");
    await flush();
    assert.match(visible(), new RegExp(`TAIL-${id}`));
    p.feed("\x1b[1;5H"); await flush();
    assert.match(visible(), new RegExp(`TASK-${id}`));
    assert.doesNotMatch(visible(), new RegExp(`TAIL-${id}`));
    p.feed("\x1b[1;5F"); await flush();
    assert.match(visible(), new RegExp(`TAIL-${id}`));
    assert.equal(p.agentSessions.activeId, id);
  }
});

test("large shared-sink history uses viewport slices and keeps input responsive across resize", async t => {
  const { p, review, spawn, text, flush, visible } = fixture(t);
  const theme = makeTheme(DEFAULT_UI);
  let rendered = 0;
  review.sessions.conversations.configure((buffer, width) => {
    rendered++;
    return makeSink(theme, () => width, process.cwd(), {}, { ...buffer, promptText: () => "> ",
      setStatus() {}, setTokens() {}, refresh() {} }, undefined, true);
  });
  spawn("one");
  for (let i = 0; i < 700; i++) {
    review.recordActor("one", { type: "turn_start", turn: 1 });
    text("one", `PARAGRAPH-${i} **formatted** ${"content ".repeat(60)}`);
    review.recordActor("one", { type: "done" });
  }
  review.sessions.conversations.lines = () => { throw new Error("full transcript materialization during paint"); };
  p.feed("\x1ba\x1b[B\r");
  await settle(); await flush();
  assert.match(visible(), /PARAGRAPH-699/);
  const count = rendered;
  p.feed("still-responsive");
  await flush(); assert.match(visible(), /still-responsive/);
  assert.equal(rendered, count);
  p.feed("\x1b[1;5H"); await flush(); assert.match(visible(), /PARAGRAPH-0/);
  p.cols = () => 70; p.render(); await flush(); assert.equal(rendered, count + 1);
  p.feed("\x1b[1;5F"); await flush(); assert.match(visible(), /PARAGRAPH-699/);
});
