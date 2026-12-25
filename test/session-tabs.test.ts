import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { DEFAULT_PANEL_PALETTE, panelPalette } from "../src/tui/panel-kit.js";
import { chatCloseHref, sessionTabHref, sessionTabId, sessionTabsRow, SESSION_TAB_PICK } from "../src/tui/session-tabs.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_LIGHT } from "../src/tui/theme.js";
import { bgRgb } from "../src/tui/rgb.js";

const now = Date.UTC(2026, 11, 16, 12);

function store(): AgentSessions {
  const sessions = new AgentSessions();
  sessions.record({ type: "turn_start", turn: 1 }, now);
  sessions.openChat("chat:a", "Aggiornare i video dei README per nuova UI");
  sessions.openChat("chat:b", "Analisi uso RAM elevato di Talos");
  sessions.record({ type: "turn_start", turn: 1 }, now, "chat:b");
  return sessions;
}

test("every live session becomes a clickable tab on one row, the active one filled with the theme primary", () => {
  const sessions = store().list(now);
  const row = sessionTabsRow(sessions, "chat:a", 160, { palette: DEFAULT_PANEL_PALETTE, newTab: true });
  const text = plainText(row);
  assert.ok(terminalWidth(row) <= 160);
  assert.match(text, /1 principale/);
  assert.match(text, /2 Aggiornare i video dei …/);
  assert.match(text, /3 Analisi uso RAM elevato… ●/);
  assert.match(text, / \+ $/);
  assert.ok(row.includes(chatCloseHref("chat:a")) && row.includes(chatCloseHref("chat:b")), "chat tabs carry a close button");
  assert.ok(!row.includes(chatCloseHref("main")), "the main tab cannot be closed");
  assert.match(text, /Aggiornare i video dei …\s+×/);
  for (const session of sessions) assert.ok(row.includes(sessionTabHref(session.id)), session.id);
  assert.ok(row.includes(SESSION_TAB_PICK));
  const active = row.indexOf(sessionTabHref("chat:a"));
  assert.ok(row.slice(active, active + 80).includes(bgRgb(DEFAULT_PANEL_PALETTE.primary)));
  assert.equal(sessionTabId(sessionTabHref("chat:é b")), "chat:é b");
  const light = panelPalette(GOBIDGROUP_LIGHT);
  assert.ok(sessionTabsRow(sessions, "main", 160, { palette: light }).includes(bgRgb(light.primary)), "colours follow the theme");
});

test("on a narrow terminal titles shrink first, then the tabs scroll keeping the active one visible", () => {
  const sessions = store().list(now);
  const narrow = sessionTabsRow(sessions, "chat:b", 60, { palette: DEFAULT_PANEL_PALETTE });
  assert.ok(terminalWidth(narrow) <= 60);
  assert.ok(narrow.includes(sessionTabHref("chat:b")));
  const tiny = sessionTabsRow(sessions, "chat:b", 26, { palette: DEFAULT_PANEL_PALETTE });
  assert.ok(terminalWidth(tiny) <= 26);
  assert.ok(tiny.includes(sessionTabHref("chat:b")), "the active tab stays on screen");
  assert.match(plainText(tiny), /‹\d/);
});

test("in the TUI the tabs sit on the first row, replace the sessions list and a click opens the session", async () => {
  const { BottomInput } = await import("../src/tui/bottom-input.js");
  const { ReviewStore } = await import("../src/tui/review-store.js");
  const review = new ReviewStore();
  review.sessions.openChat("chat:a", "Aggiornare i video");
  review.sessions.record({ type: "user_message", id: "u1", text: "rifai i video", at: now }, now, "chat:a");
  const links: string[] = [];
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, review,
    onChatLink: href => { links.push(href); }, onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void;
    linkButtons: { href: string; row: number; start: number }[]; handleMouse(button: number, x: number, y: number, press: boolean): void };
  p.active = true; p.cols = () => 120; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
  input.refresh();
  assert.match(plainText(p.paintedRows[0]!), /1 principale .*2 Aggiornare i video/);
  assert.ok(!p.paintedRows.some(row => plainText(row).includes("Alt+A")), "the sessions list below the composer is gone");
  const tab = p.linkButtons.find(link => link.href === sessionTabHref("chat:a"))!;
  assert.equal(tab.row, 1);
  p.handleMouse(0, tab.start + 2, tab.row, true);
  assert.deepEqual(links, ["talos-chat:open:chat%3Aa"]);
  assert.ok(input.viewAgent("chat:a"));
  assert.match(plainText(p.paintedRows[0]!), /2 Aggiornare i video/, "the tabs stay on top inside a chat view");
});

test("the + tab opens a picker with a new chat on top and the saved sessions to resume; a pick runs its link", async () => {
  const { BottomInput } = await import("../src/tui/bottom-input.js");
  const { ReviewStore } = await import("../src/tui/review-store.js");
  const { createChatPicker, chatPickerContent } = await import("../src/tui/chat-picker.js");
  const { CHAT_NEW_HREF, chatResumeHref } = await import("../src/tui/chat-sidebar.js");
  const chats = { now, open: [{ id: "main", title: "Principale", state: "idle" as const, preview: "", active: true, main: true }],
    saved: [{ id: "old-1", title: "Sidebar col cielo", updatedAt: now - 3 * 3_600_000 }, { id: "old-2", title: "", updatedAt: now - 120_000 }] };
  const content = chatPickerContent(chats, now);
  assert.deepEqual(content.sections.flatMap(section => section.choices.map(choice => [choice.label, choice.detail, choice.command])), [
    ["+ Nuova chat", "Alt+N", CHAT_NEW_HREF], ["Sidebar col cielo", "3 h", chatResumeHref("old-1")], ["Senza titolo", "2 min", chatResumeHref("old-2")]]);
  assert.match(chatPickerContent({ ...chats, saved: [] }, now).intro, /Nessuna sessione salvata/);
  const links: string[] = [];
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, review: new ReviewStore(),
    onChatKey: () => true, onChatLink: href => { links.push(href); },
    createChatPicker: (backdrop, close, run) => createChatPicker({ chats: () => chats, backdrop, close, run }),
    onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void; screen: unknown;
    linkButtons: { href: string; row: number; start: number }[]; handleMouse(button: number, x: number, y: number, press: boolean): void; handleKey(text: string, key: object): void };
  p.active = true; p.cols = () => 120; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
  input.refresh();
  assert.match(plainText(p.paintedRows[0]!), /1 principale .* \+ $/);
  const plus = p.linkButtons.find(item => item.href === SESSION_TAB_PICK)!;
  p.handleMouse(0, plus.start + 1, plus.row, true);
  assert.ok(p.screen, "the picker is open");
  input.refresh();
  const screen = p.paintedRows.map(row => plainText(row)).join("\n");
  assert.match(screen, /Apri una chat/);
  assert.match(screen, /\+ Nuova chat/);
  assert.match(screen, /Sidebar col cielo/);
  const target = p.paintedRows.findIndex(row => plainText(row).includes("Sidebar col cielo"));
  const column = plainText(p.paintedRows[target]!).indexOf("Sidebar col cielo");
  p.handleMouse(0, column + 2, target + 1, true);
  assert.deepEqual(links, [chatResumeHref("old-1")]);
  assert.ok(!p.screen, "the picker closes after the pick");
});

test("tabs that do not fit are one click away from the counter at the edge", () => {
  const sessions = store().list(now);
  const last = sessionTabsRow(sessions, "chat:b", 26, { palette: DEFAULT_PANEL_PALETTE });
  assert.match(plainText(last), /‹2/);
  assert.ok(last.includes(sessionTabHref("chat:a")), "the left counter opens the nearest hidden tab");
  const first = sessionTabsRow(sessions, "main", 26, { palette: DEFAULT_PANEL_PALETTE });
  assert.match(plainText(first), /2›/);
  assert.ok(first.includes(sessionTabHref("chat:a")), "the right counter opens the nearest hidden tab");
});
