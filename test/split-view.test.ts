import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { SPLIT_MIN_COLUMNS, SplitView } from "../src/tui/split-view.js";
import { runSplitCommand, swapSplit, toggleSplit, type SplitNavigation } from "../src/tui/split-command.js";
import type { ParallelChatHost } from "../src/tui/parallel-chat-host.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

interface Probe {
  active: boolean; paintedRows: readonly string[]; contentColumns: number;
  cols(): number; rows(): number; paint(rows: readonly string[]): void;
  linkButtons: { href: string; row: number; start: number }[];
  handleMouse(button: number, x: number, y: number, press: boolean): void;
  dispatchKey(s: string, k: object): void;
  wrapEntries(entries: readonly unknown[], width: number): readonly unknown[];
}

function screen(width = 160) {
  const review = new ReviewStore(), size = { width, height: 30 };
  for (const [id, title] of [["chat:a", "Rifai i test"], ["chat:b", "Traduzioni"]] as const) review.sessions.openChat(id, title);
  review.sessions.record({ type: "user_message", id: "u1", text: "domanda laterale", at: 1 }, 1, "chat:a");
  const nav: SplitNavigation = { host: () => ({ ids: () => review.sessions.list().map(item => item.id), viewed: () => {},
    chats: { get: (id: string) => review.sessions.get(id), list: () => [{ id: "chat:a", updatedAt: 5 }, { id: "chat:b", updatedAt: 2 }] } }) as unknown as ParallelChatHost,
    view: id => input.viewAgent(id), viewed: () => input.viewedSession, notify: text => { notices.push(text); }, split: () => input.split, columns: () => size.width, refresh: () => input.refresh() };
  const notices: string[] = [];
  const input: BottomInput = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {},
    taskSidebar: () => ["COLONNA"], onSplit: action => { if (action === "swap") swapSplit(nav); else void toggleSplit(nav); } });
  const p = input as unknown as Probe;
  p.active = true; p.cols = () => size.width; p.rows = () => size.height; p.paint = rows => { p.paintedRows = rows; };
  const halves = () => p.paintedRows.map(row => plainText(row)).filter(row => row.includes("│")).map(row => { const at = row.indexOf("│"); return [row.slice(0, at), row.slice(at + 1)] as const; });
  const left = () => halves().map(half => half[0]).join("\n"), right = () => halves().map(half => half[1]).join("\n");
  return { input, p, nav, size, notices, review, left, right, text: () => p.paintedRows.map(row => plainText(row)).join("\n") };
}

const alt = (name: string) => ({ name, meta: true, ctrl: false, shift: false });

test("Alt+L opens the latest chat beside the main one, Alt+X swaps them and Alt+L closes", () => {
  const s = screen(); s.input.write("risposta principale"); s.input.refresh();
  assert.match(s.text(), /COLONNA/);
  s.p.dispatchKey("l", alt("l"));
  assert.match(s.left(), /risposta principale/); assert.match(s.right(), /Rifai i test[\s\S]*domanda laterale/);
  assert.doesNotMatch(s.text(), /COLONNA/, "the second chat takes the place of the side column");
  assert.ok(s.p.paintedRows.every(row => terminalWidth(row.replace(/\x1b\[\d+G/g, "")) <= 160));
  s.p.dispatchKey("x", alt("x"));
  assert.equal(s.input.viewedSession, "chat:a");
  assert.match(s.left(), /domanda laterale/); assert.match(s.right(), /principale[\s\S]*risposta principale/);
  s.p.dispatchKey("l", alt("l"));
  assert.match(s.text(), /COLONNA/); assert.equal(s.input.split.other, undefined);
});

test("a narrow terminal goes back to one column and a wide one shows both again", async () => {
  const s = screen(); await runSplitCommand(s.nav, "3");
  assert.match(s.right(), /Traduzioni/);
  s.size.width = SPLIT_MIN_COLUMNS - 1; s.input.refresh();
  assert.equal(s.input.split.shown, false); assert.equal(s.p.contentColumns, SPLIT_MIN_COLUMNS - 1); assert.doesNotMatch(s.text(), /Traduzioni[^│]*Alt\+X/);
  s.size.width = SPLIT_MIN_COLUMNS; s.input.refresh();
  assert.equal(s.input.split.shown, true); assert.match(s.right(), /Traduzioni/);
  await runSplitCommand(s.nav, "close"); s.size.width = 80; await runSplitCommand(s.nav, "2");
  assert.match(s.notices.at(-1)!, /110/);
});

test("the wheel scrolls only the chat under the pointer and links in the second chat stay still", async () => {
  const s = screen();
  s.input.write(Array.from({ length: 80 }, (_, i) => "principale " + i).join("\n"));
  s.input.viewAgent("chat:a"); await runSplitCommand(s.nav, "1");
  assert.match(s.right(), /principale 79/);
  for (let i = 0; i < 5; i++) s.p.handleMouse(64, 120, 10, true);
  s.input.refresh();
  assert.doesNotMatch(s.right(), /principale 79/); assert.match(s.right(), /principale 59/);
  assert.match(s.left(), /domanda laterale/);
  const swap = s.p.linkButtons.find(link => link.href === "talos-split:swap")!;
  s.p.handleMouse(0, swap.start, swap.row, true);
  assert.equal(s.input.viewedSession, "main");
  const view = new SplitView();
  const [, body] = view.compose(["", ""], ["", "\x1b]8;;talos-details:toggle\x1b\\apri\x1b]8;;\x1b\\"], { width: 120, top: 0, columns: 59, rule: "" });
  assert.doesNotMatch(body!, /talos-details/);
});

test("scrolling the first chat does not lay out the second one again", async () => {
  const s = screen();
  s.input.write(Array.from({ length: 3000 }, (_, i) => "principale " + i).join("\n"));
  s.input.viewAgent("chat:a"); await runSplitCommand(s.nav, "1");
  const wrap = s.p.wrapEntries.bind(s.input); let rows = 0;
  s.p.wrapEntries = (entries, width) => { rows += entries.length; return wrap(entries, width); };
  s.input.viewAgent("main"); s.input.refresh(); rows = 0;
  const top = s.left();
  for (let i = 0; i < 20; i++) { s.p.handleMouse(64, 10, 10, true); s.input.refresh(); }
  assert.notEqual(s.left(), top); assert.match(s.right(), /domanda laterale/);
  assert.equal(rows, 0, "neither chat is laid out again while scrolling");
});

test("closing the second chat ends the split, opening it on the left swaps", () => {
  const split = new SplitView(), sessions = new AgentSessions(); sessions.openChat("chat:a", "A");
  const live = (id: string) => !!sessions.get(id)?.live;
  split.open("chat:a");
  assert.deepEqual(split.slot("main", 160, 40, live), { id: "chat:a", columns: 79 });
  assert.equal(split.slot("chat:a", 160, 40, live)?.id, "main");
  assert.equal(split.slot("main", 160, 40, live)?.id, "chat:a");
  sessions.delete("chat:a");
  assert.equal(split.slot("main", 160, 40, live), undefined); assert.equal(split.other, undefined);
});
