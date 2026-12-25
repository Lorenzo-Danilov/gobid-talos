import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { BottomInput, type BottomInputHandlers } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { makeSink } from "../src/tui/repl.js";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { TalosUiConfig } from "../src/core/config.js";
import type { ConversationState } from "../src/tui/conversation-state.js";
import type { AgentEvent } from "../src/core/types.js";

interface Probe {
  active: boolean; paintedRows: readonly string[]; expandedTools: Set<string>;
  linkButtons: readonly { href: string; row: number; start: number; end: number }[];
  viewedConversation: ConversationState; inConversation<T>(state: ConversationState, run: () => T): T; renderedLog(): readonly string[];
  cols(): number; rows(): number; render(force?: boolean): void; feed(text: string): void;
}
const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
const answer = Array.from({ length: 60 }, (_, index) => `riga di risposta ${index}`).join("\n\n");
const command = { type: "tool_call" as const, id: "c1", name: "bash", input: { command: "git status", description: "Stato del repo" } };
const turn: readonly AgentEvent[] = [
  { type: "turn_start", turn: 1 },
  { type: "tool_call", call: command },
  { type: "tool_result", result: { type: "tool_result", callId: "c1", output: "pulito\nuno\ndue\ntre\nquattro" } },
  { type: "text", delta: answer },
  { type: "done" },
];

function fixture(t: TestContext, columns: number, handlers: Partial<BottomInputHandlers> = {}) {
  const review = new ReviewStore();
  review.sessions.conversations.configure((control, width, now) =>
    makeSink(theme, () => width, process.cwd(), {}, control, undefined, "session", undefined, undefined, now));
  for (const id of ["chat:a", "chat:b"]) review.sessions.openChat(id, `Chat ${id.at(-1)}`);
  const ui: BottomInput = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {},
    onChatKey: () => false, onChatLink: href => { const id = /^talos-chat:open:(.+)$/.exec(href)?.[1]; if (id) ui.viewAgent(decodeURIComponent(id)); }, ...handlers });
  const probe = ui as unknown as Probe;
  probe.cols = () => columns; probe.rows = () => 24;
  const original = stdout.write;
  stdout.write = (() => true) as typeof stdout.write;
  probe.active = true;
  t.after(() => { probe.active = false; stdout.write = original; });
  const click = (href: RegExp) => {
    const link = probe.linkButtons.find(item => href.test(item.href));
    assert.ok(link, `${href} must be clickable at ${columns} columns`);
    probe.feed(`\x1b[<0;${link.start};${link.row}M`); probe.feed(`\x1b[<0;${link.start};${link.row}m`);
    probe.render();
  };
  return { ui, review, probe, click, rows: () => probe.paintedRows.map(row => plainText(row).trimEnd()) };
}

for (const columns of [40, 60, 80, 100, 160]) test(`session tabs stay clickable from every chat at ${columns} columns`, t => {
  const { ui, probe, click } = fixture(t, columns);
  probe.render(true);
  click(/^talos-session:chat%3Ab$/);
  assert.equal(ui.viewedSession, "chat:b");
  click(/^talos-session:(?:main|chat%3Aa)$/);
  assert.notEqual(ui.viewedSession, "chat:b");
  if (ui.viewedSession !== "main") click(/^talos-session:main$/);
  assert.equal(ui.viewedSession, "main");
});

test("a parallel chat is drawn exactly like the main chat, prompt pinned and scroll included", t => {
  const { ui, review, probe, rows } = fixture(t, 100);
  const prompt = "metti che puo leggere le memorie";
  ui.write(renderUserMessage(prompt, theme, 100));
  const sink = makeSink(theme, () => 100, process.cwd(), {}, ui as never);
  for (const event of turn) { review.record(event); sink(event); }
  review.finish(); sink.close();
  review.sessions.record({ type: "user_message", id: "u", text: prompt, at: 1 }, Date.now(), "chat:a");
  for (const event of turn) review.sessions.record(event, Date.now(), "chat:a");
  const drawn = () => probe.inConversation(probe.viewedConversation, () => probe.renderedLog().map(row => plainText(row).trimEnd()));
  probe.render(true);
  const main = drawn();
  assert.match(rows()[2]!, /› metti che puo leggere le memorie/);
  assert.ok(ui.viewAgent("chat:a")); probe.render(true);
  assert.deepEqual(drawn(), main);
  assert.match(rows()[2]!, /› metti che puo leggere le memorie/);
  probe.feed("\x1b[<64;10;8M"); probe.render(true);
  assert.equal(probe.viewedConversation.scrollOffset, 4);
  assert.ok(rows().some(row => /Torna in fondo/.test(row)));
  assert.ok(ui.viewAgent("main")); probe.render(true);
  assert.equal(probe.viewedConversation.scrollOffset, 0, "scrolling a chat never moves the main one");
  assert.ok(ui.viewAgent("chat:a")); probe.render(true);
  assert.equal(probe.viewedConversation.scrollOffset, 4, "each chat keeps its own place");
});

test("operation details open with a click in a parallel chat without touching the main one", t => {
  const { ui, review, probe, click, rows } = fixture(t, 80);
  review.sessions.record({ type: "user_message", id: "u", text: "controlla", at: 1 }, Date.now(), "chat:a");
  for (const event of turn.slice(0, 3)) review.sessions.record(event, Date.now(), "chat:a");
  ui.write("principale");
  assert.ok(ui.viewAgent("chat:a")); probe.render(true);
  assert.ok(!rows().some(row => /quattro/.test(row)));
  click(/^talos-details/);
  assert.ok(rows().some(row => /quattro/.test(row)));
  assert.ok(ui.viewAgent("main")); probe.render(true);
  assert.equal(probe.expandedTools.size, 0);
  assert.ok(rows().some(row => /principale/.test(row)));
});

test("a parallel chat has its own task sections and keeps them as the user left them", t => {
  const { ui, review, probe, rows } = fixture(t, 100);
  const send = (event: AgentEvent): void => review.sessions.record(event, Date.now(), "chat:a");
  const mark = (id: string, output: string): void => {
    send({ type: "tool_call", call: { type: "tool_call", id, name: "gobidgroup_mark", input: { task: "T01" } } });
    send({ type: "tool_result", result: { type: "tool_result", callId: id, output } });
  };
  send({ type: "user_message", id: "u", text: "controlla", at: 1 });
  send(turn[0]!);
  mark("m1", "[g] T01 0x01 -> running (Leggere lo stato)");
  send(turn[1]!); send(turn[2]!);
  assert.ok(ui.viewAgent("chat:a")); probe.render(true);
  assert.ok(rows().some(row => /^ [◐◓◑◒] Leggere lo stato/.test(row)));
  assert.ok(rows().some(row => /^ │ .*Stato del repo/.test(row)));
  mark("m2", "[g] T01 0x01 -> completed (Leggere lo stato)");
  send({ type: "done" });
  probe.render(true);
  const folded = rows().findIndex(row => /^ ✓ Leggere lo stato.*▸ 1 operazione/.test(row));
  assert.ok(folded >= 0);
  assert.ok(!rows().some(row => /Stato del repo/.test(row)));
  probe.feed(`\x1b[<0;5;${folded + 1}M`); probe.feed(`\x1b[<0;5;${folded + 1}m`); probe.render(true);
  assert.ok(rows().some(row => /Stato del repo/.test(row)));
  assert.ok(ui.viewAgent("main")); probe.render(true);
  assert.ok(!rows().some(row => /Leggere lo stato/.test(row)));
  assert.ok(ui.viewAgent("chat:a")); probe.render(true);
  assert.ok(rows().some(row => /Stato del repo/.test(row)), "still open after a visit to the main chat");
});

test("a slash command typed in a parallel chat is run for that chat and never sent as a message", async t => {
  const commands: string[] = [], sent: string[] = [];
  const { ui, probe } = fixture(t, 100, {
    onSessionCommand: async (session, line) => { commands.push(`${session.id} ${line}`); },
    onSessionSubmit: (_session, text) => { sent.push(text); return { ok: true }; },
  });
  assert.ok(ui.viewAgent("chat:a")); probe.render(true);
  probe.feed("/resume"); probe.feed("\x1b"); await new Promise(resolve => setTimeout(resolve, 80));
  probe.feed("\r"); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(commands, ["chat:a /resume"]);
  assert.deepEqual(sent, []);
});
