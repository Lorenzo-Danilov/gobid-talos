import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { Terminal } from "@xterm/headless";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { AgentSessionsScreen } from "../src/tui/agent-sessions-screen.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { ScreenKey } from "../src/tui/terminal-screen.js";

function lifecycle(store: AgentSessions, id: string, state: "spawned" | "despawned", at = 1000, actor = id) {
  store.record({ type: "kingdom", phase: "session", kingdomId: "team", sessionId: id, slug: actor, state, at, goal: `Task ${actor}` });
}
function usage(store: AgentSessions, id: string, actor = id) {
  store.record({ type: "usage", persisted: true, record: { id: `usage-${id}`, sessionId: id, actor,
    providerId: "fake", model: "fake/model", at: 2000,
    usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 5 } } });
}

test("worker tokens include cache, stay separate from main and are not counted twice", () => {
  const store = new AgentSessions();
  store.begin("main task", 500);
  lifecycle(store, "worker", "spawned");
  usage(store, "worker");
  usage(store, "worker");
  store.record({ type: "turn_end", stopReason: "end", usage: { inputTokens: 100, outputTokens: 20 } }, 2100, "worker");
  store.record({ type: "kingdom", phase: "usage", slug: "worker", inputTokens: 100, outputTokens: 20, totalTokens: 120, turns: 1, at: 2100 });
  assert.equal(store.get("worker", 7000)?.inputTokens, 155);
  assert.equal(store.get("worker", 7000)?.outputTokens, 20);
  assert.equal(store.get("worker", 7000)?.elapsedMs, 6000);
  assert.equal(store.get("main", 7000)?.inputTokens, 0);
  assert.equal(store.get("main", 7000)?.elapsedMs, 6500);
  store.record({ type: "done" }, 7100, "worker");
  assert.equal(store.get("worker")?.live, true, "a response ending does not despawn the worker");
  lifecycle(store, "worker", "despawned", 8000);
  assert.equal(store.get("worker", 20_000)?.elapsedMs, 7000, "duration freezes at despawn");
  assert.deepEqual(store.list().map(s => s.id), ["main"]);
});

test("arrows select, Enter switches, main stays accessible and despawn returns automatically", () => {
  const store = new AgentSessions();
  lifecycle(store, "one", "spawned");
  lifecycle(store, "two", "spawned");
  const view = new AgentSessionsScreen(store);
  view.key("", { name: "down" });
  assert.equal(view.selectedId, "one");
  assert.equal(view.activeId, "main");
  view.key("", { name: "return" });
  assert.equal(view.activeId, "one");
  view.key("", { name: "escape" });
  assert.equal(view.activeId, "one", "Escape does not navigate sessions");
  view.key("", { name: "down" });
  view.key("", { name: "return" });
  assert.equal(view.activeId, "two");
  lifecycle(store, "one", "despawned", 2000);
  assert.equal(view.activeId, "two", "another worker ending must not switch the viewport");
  view.key("", { name: "up" });
  assert.equal(view.key("", { name: "return" }), "close");
  assert.equal(view.activeId, "main");
  view.key("", { name: "down" });
  view.key("", { name: "return" });
  lifecycle(store, "three", "spawned", 2500);
  lifecycle(store, "two", "despawned", 3000);
  assert.equal(view.activeId, "main");
  assert.equal(view.selectedId, "main");
  assert.equal(view.focused, false);
  assert.equal(store.hasAgents, true, "return to main even while another worker remains alive");
});

test("streaming output and tool results stay in their own session and are safe for terminals", () => {
  const review = new ReviewStore();
  for (const actor of ["read", "test"]) lifecycle(review.sessions, actor, "spawned");
  review.recordActor("read", { type: "text", delta: "Reading " });
  review.recordActor("read", { type: "text", delta: "source files" });
  review.recordActor("read", { type: "tool_call", call: { type: "tool_call", id: "same", name: "read_file", input: { path: "src/main.ts" } } });
  review.recordActor("test", { type: "tool_call", call: { type: "tool_call", id: "same", name: "bash", input: { command: "bun test" } } });
  review.recordActor("test", { type: "tool_result", result: { type: "tool_result", callId: "same", output: "\x1b[2Jtests passed\x1b]52;c;secret\x07" } });
  assert.match(review.sessions.get("read")!.transcript.join("\n"), /Reading source files/);
  assert.doesNotMatch(review.sessions.get("read")!.transcript.join("\n"), /tests passed/);
  assert.match(review.sessions.get("test")!.transcript.join("\n"), /tests passed/);
  assert.doesNotMatch(review.sessions.get("test")!.transcript.join("\n"), /\x1b|secret/);
});

test("new sessions with a reused name do not inherit old duration, transcript or tokens", () => {
  const store = new AgentSessions();
  lifecycle(store, "first", "spawned", 1000, "reader");
  usage(store, "first", "reader");
  lifecycle(store, "first", "despawned", 2000, "reader");
  lifecycle(store, "second", "spawned", 3000, "reader");
  assert.equal(store.get("second", 3500)?.elapsedMs, 500);
  assert.equal(store.get("second")?.usageKnown, false);
  assert.deepEqual(store.get("second")?.transcript, []);
  assert.equal(store.get("first")?.inputTokens, 155);
});

test("restored main usage excludes child sessions and unknown usage stays explicit", () => {
  const store = new AgentSessions();
  const base = { sessionId: "saved-main", model: "fake/m", providerId: "fake", at: 1000 };
  store.restoreMain({ incomplete: false, records: [
    { ...base, id: "parent", usage: { inputTokens: 10, outputTokens: 2 } },
    { ...base, id: "child", actor: "reader", usage: { inputTokens: 1000, outputTokens: 200 } },
    { ...base, id: "missing" },
  ] });
  assert.equal(store.get("main")?.inputTokens, 10);
  assert.equal(store.get("main")?.outputTokens, 2);
  assert.equal(store.get("main")?.usageMissing, true);
  lifecycle(store, "reader", "spawned");
  assert.equal(store.get("reader")?.usageKnown, false);
  const view = new AgentSessionsScreen(store);
  view.key("", { name: "down" });
  view.key("", { name: "return" });
  assert.match(plainText(view.render(100, 24).join("\n")), /— tokens/);
});

test("session list and transcript fit narrow terminals and retain the selected row in long teams", () => {
  const store = new AgentSessions();
  for (let i = 0; i < 12; i++) lifecycle(store, `agent-${i}`, "spawned", Date.now());
  const view = new AgentSessionsScreen(store);
  for (let i = 0; i < 12; i++) view.key("", { name: "down" });
  view.key("", { name: "return" });
  for (const width of [28, 48, 80, 120]) {
    for (const height of [7, 14, 24]) {
      const lines = view.render(width, height);
      assert.ok(lines.length <= height);
      assert.ok(lines.every(line => terminalWidth(line) < width));
      assert.match(plainText(lines.join("\n")), /agent-11/);
    }
  }
});

interface InputProbe {
  active: boolean;
  buffer: string;
  cursor: number;
  screen: unknown;
  agentSessions: AgentSessionsScreen;
  render(): void;
  feed(text: string): void;
  dispatchKey(text: string, key: ScreenKey): void;
  cols(): number;
  rows(): number;
}

test("real terminal input switches without submitting a draft, preserves main scrollback and restores on despawn", async () => {
  const review = new ReviewStore();
  let submissions = 0;
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [],
    completion: () => null, hint: () => "", onSubmit: async () => { submissions++; }, onQuit: () => {} });
  const probe = input as unknown as InputProbe;
  const terminal = new Terminal({ cols: 100, rows: 24, allowProposedApi: true });
  let output = "";
  const original = stdout.write;
  stdout.write = ((chunk: unknown) => { output += String(chunk); return true; }) as typeof stdout.write;
  const unsubscribe = review.sessions.subscribe(() => input.refresh());
  try {
    probe.active = true;
    probe.cols = () => 100;
    probe.rows = () => 24;
    input.write("MAIN CHAT\n");
    lifecycle(review.sessions, "reader", "spawned", Date.now());
    review.recordActor("reader", { type: "text", delta: "WORKER OUTPUT" });
    probe.buffer = "draft to main";
    probe.cursor = probe.buffer.length;
    probe.feed("\x1ba");
    probe.feed("\x1b[B\r");
    assert.equal(probe.agentSessions.activeId, "reader");
    await new Promise<void>(resolve => terminal.write(output, resolve));
    output = "";
    assert.equal(terminal.buffer.active.type, "alternate");
    const visible = Array.from({ length: terminal.rows }, (_, i) => terminal.buffer.active.getLine(i)?.translateToString(true) ?? "").join("\n");
    assert.match(visible, /WORKER OUTPUT/);
    assert.doesNotMatch(visible, /MAIN CHAT/);
    input.write("MAIN CONTINUES\n");
    lifecycle(review.sessions, "reader", "despawned", Date.now());
    await new Promise<void>(resolve => terminal.write(output, resolve));
    assert.equal(terminal.buffer.active.type, "alternate");
    assert.equal(probe.screen, null);
    assert.equal(probe.agentSessions.activeId, "main");
    assert.equal(probe.buffer, "draft to main");
    assert.equal(probe.cursor, "draft to main".length);
    assert.equal(submissions, 0);
    const restored = Array.from({ length: terminal.buffer.active.length }, (_, i) => terminal.buffer.active.getLine(i)?.translateToString(true) ?? "").join("\n");
    assert.match(restored, /MAIN CHAT/);
    assert.match(restored, /MAIN CONTINUES/);
    assert.match(restored, /draft to main/);
  } finally {
    unsubscribe();
    probe.active = false;
    stdout.write = original;
    terminal.dispose();
  }
});
