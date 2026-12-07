import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { AgentDirectoryScreen } from "../src/tui/agent-directory-screen.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TerminalScreen } from "../src/tui/terminal-screen.js";
import type { AgentSessionsScreen } from "../src/tui/agent-sessions-screen.js";

function fixture() {
  const store = new ReviewStore();
  for (const id of ["reader", "writer"]) store.sessions.record({ type: "kingdom", phase: "session", kingdomId: "team",
    sessionId: id, slug: id, state: "spawned", at: Date.now(), goal: `Task ${id}` });
  return store;
}
test("subagent directory fits the viewport and opens chats with keyboard or mouse", () => {
  const store = fixture(), opened: string[] = [];
  const screen = new AgentDirectoryScreen(store.sessions, "main", id => opened.push(id));
  for (const width of [20, 80, 150]) for (const height of [5, 12, 30]) {
    const rows = screen.render(width, height);
    assert.equal(rows.length, height); assert.ok(rows.every(row => terminalWidth(row) < width));
  }
  screen.key("", { name: "down" }); screen.key("", { name: "return" });
  assert.deepEqual(opened, ["reader"]);
  const rows = screen.render(100, 24), row = rows.findIndex(row => plainText(row).includes("writer"));
  screen.pointer(5, row + 1, true); assert.deepEqual(opened, ["reader", "writer"]);
  assert.equal(screen.key("", { ctrl: true, name: "r" }), "close");
});
test("Ctrl+R opens an interactive worker chat and preserves independent main and worker drafts", t => {
  const original = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  const sent: string[] = []; let main = 0;
  const ui = new BottomInput({ review: fixture(), promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => { main++; }, onQuit: () => {},
    onSessionSubmit: (session, text) => { sent.push(`${session.id}:${text}`); return { ok: true }; } });
  const probe = ui as unknown as { active: boolean; buffer: string; cursor: number; screen: TerminalScreen | null;
    agentSessions: AgentSessionsScreen; feed(text: string): void; cols(): number; rows(): number };
  probe.active = true; probe.cols = () => 100; probe.rows = () => 24;
  t.after(() => { ui.requestQuit(); stdout.write = original; });
  probe.feed("main draft\x12"); assert.ok(probe.screen instanceof AgentDirectoryScreen);
  probe.feed("\x1b[B\r"); assert.equal(probe.agentSessions.activeId, "reader"); assert.equal(probe.buffer, "");
  probe.feed("follow-up\rworker draft"); assert.deepEqual(sent, ["reader:follow-up"]); assert.equal(main, 0);
  probe.feed("\x12\x1b[H\r"); assert.equal(probe.agentSessions.activeId, "main"); assert.equal(probe.buffer, "main draft");
  probe.feed("\x12\x1b[B\r"); assert.equal(probe.buffer, "worker draft");
});
