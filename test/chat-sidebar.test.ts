import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionSidebarRows, type SessionSidebarData } from "../src/tui/session-sidebar.js";
import { SessionSidebarSource } from "../src/tui/session-sidebar-source.js";
import { CHAT_NEW_HREF, chatOpenHref, chatResumeHref, relativeAge, SIDEBAR_VIEW_HREF, type SidebarChats } from "../src/tui/chat-sidebar.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const now = Date.UTC(2026, 11, 16, 12);
const chats: SidebarChats = { view: "chats", now, open: [
  { id: "main", title: "Ridisegno pannelli", state: "idle", preview: "Build verde", active: false, main: true },
  { id: "chat:a", title: "Rifai i test", state: "running", preview: "bash bun test", active: true },
  { id: "chat:b", title: "Import skill", state: "done", preview: "Tutti i test passano.", active: false },
  { id: "chat:c", title: "Deploy", state: "waiting", preview: "npm publish", active: false },
], saved: [{ id: "old-1", title: "Sidebar col cielo", updatedAt: now - 3 * 3600_000 }, { id: "old-2", title: "Benchmark", updatedAt: now - 2 * 86_400_000 }] };
const data: SessionSidebarData = { title: "Ridisegno pannelli", mcp: [], groups: [{ title: "Lavoro", tasks: [{ id: "T1", title: "Analisi", status: "running" }] }], location: "~/p:develop", chats };

test("the chats view replaces the session sections with every chat, its state, preview, new chat and recent chats of the folder", () => {
  const rows = sessionSidebarRows(data, 44, theme);
  const text = rows.map(row => plainText(row));
  assert.ok(rows.every(row => terminalWidth(row) <= 44));
  assert.ok(text.some(row => /^\s*‹ Sessione\s+Chat$/.test(row)), "a back link replaces the old switcher");
  assert.ok(!text.some(row => /[━─]{6}/.test(row)), "no rule row under the header");
  assert.ok(!text.some(row => /Analisi/.test(row)), "session sections are hidden in the chats view");
  assert.match(text.find(row => row.includes("Rifai i test"))!, /^\s*› ● Rifai i test\s+2$/);
  assert.match(text.find(row => row.includes("Import skill"))!, /✓ Import skill\s+3$/);
  assert.match(text.find(row => row.includes("Deploy"))!, /! Deploy\s+4$/);
  assert.match(text.find(row => row.includes("Ridisegno pannelli"))!, /○ Ridisegno pannelli\s+1$/);
  assert.ok(text.some(row => row.trim() === "pronta · Tutti i test passano.")); assert.ok(text.some(row => row.trim() === "elabora · bash bun test"));
  assert.ok(text.some(row => /\+ Nuova chat\s+Alt\+N$/.test(row)));
  assert.match(text.find(row => row.includes("Sidebar col cielo"))!, /^\s+Sidebar col cielo\s+3 h$/);
  const joined = rows.join("\n");
  for (const href of [CHAT_NEW_HREF, chatOpenHref("chat:a"), chatOpenHref("main"), chatResumeHref("old-1"), SIDEBAR_VIEW_HREF.session]) assert.ok(joined.includes(href), href);
});

test("the session view has no view switcher and no chat strip: the open chats live in the tabs on top", () => {
  const rows = sessionSidebarRows({ ...data, chats: { ...chats, view: "session" } }, 44, theme);
  const text = rows.map(row => plainText(row));
  assert.ok(text.some(row => /Analisi/.test(row)));
  assert.ok(!text.some(row => /Rifai i test|Sessione\s+Chat|[━─]{6}/.test(row)), "no tabs row, rule or strip in the column");
  assert.ok(!rows.join("").includes(SIDEBAR_VIEW_HREF.chats));
});

test("the source switches view on the tab links and shows the column once parallel chats exist", () => {
  let open = chats.open.slice(0, 1);
  const source = new SessionSidebarSource({ title: () => null, started: () => false, cwd: () => "/p", branch: async () => null,
    context: () => ({ tokens: 0, window: 0 }), cost: () => 0, mcp: () => [], groups: () => [], refresh: () => {},
    chats: () => ({ open, saved: [] }) });
  assert.equal(source.rows(40, 20, theme), null);
  open = chats.open;
  assert.ok(source.rows(40, 20, theme));
  assert.equal(source.view, "session");
  assert.ok(source.toggle("view-chats"));
  assert.equal(source.data().chats?.view, "chats");
  source.toggle("view-session");
  assert.equal(source.view, "session");
});

test("ages read as minutes, hours and days", () => {
  assert.equal(relativeAge(now - 20_000, now), "ora");
  assert.equal(relativeAge(now - 12 * 60_000, now), "12 min");
  assert.equal(relativeAge(now - 5 * 3600_000, now), "5 h");
  assert.equal(relativeAge(now - 3 * 86_400_000, now), "3 g");
});

test("in the TUI a chat view keeps the column, its links switch chats and Alt+N / Alt+digit reach the chat handler", async () => {
  const { BottomInput } = await import("../src/tui/bottom-input.js");
  const { ReviewStore } = await import("../src/tui/review-store.js");
  const review = new ReviewStore();
  review.sessions.openChat("chat:a", "Rifai i test");
  review.sessions.record({ type: "user_message", id: "u1", text: "scrivi i test della colonna", at: now }, now, "chat:a");
  const links: string[] = [], keys: (string | number)[] = [];
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, review,
    taskSidebar: (w, h) => sessionSidebarRows({ ...data, chats: { ...chats, view: "chats" } }, w, theme, { height: h }),
    onChatLink: href => { links.push(href); }, onChatKey: key => { keys.push(key); return true; },
    onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void;
    linkButtons: { href: string; row: number; start: number }[]; handleMouse(button: number, x: number, y: number, press: boolean): void;
    dispatchKey(s: string, k: object): void };
  p.active = true; p.cols = () => 170; p.rows = () => 36; p.paint = rows => { p.paintedRows = rows; };
  assert.ok(input.viewAgent("chat:a"));
  assert.equal(input.viewedSession, "chat:a");
  input.refresh();
  const painted = p.paintedRows.map(row => plainText(row)).join("\n");
  assert.match(painted, /› ● Rifai i test/, "the column stays visible while a chat is on screen");
  const target = p.linkButtons.find(link => link.href === chatOpenHref("main"));
  assert.ok(target, "the chat rows are clickable");
  p.handleMouse(0, target!.start + 1, target!.row, true);
  assert.deepEqual(links, [chatOpenHref("main")]);
  p.dispatchKey("\x1bn", { name: "n", meta: true, ctrl: false, shift: false, sequence: "\x1bn" });
  p.dispatchKey("\x1b3", { name: "3", meta: true, ctrl: false, shift: false, sequence: "\x1b3" });
  assert.deepEqual(keys, ["new", 2]);
});

test("column links keep the theme colours: no button face at rest, only an underline under the pointer", async () => {
  const { renderLinkButtons } = await import("../src/tui/link-button.js");
  const tab = "\x1b]8;;" + SIDEBAR_VIEW_HREF.session + "\x1b\\\x1b[1m\x1b[33mSessione\x1b[0m\x1b]8;;\x1b\\";
  const chat = "  \x1b]8;;" + chatOpenHref("chat:a") + "\x1b\\\x1b[37mRifai i test\x1b[0m\x1b]8;;\x1b\\";
  const rest = renderLinkButtons([tab, chat]);
  assert.equal(rest.links.length, 2);
  assert.ok(rest.rows.every(row => !/\x1b\[48;/.test(row)), "no background is painted behind the column links");
  assert.ok(rest.rows[0]!.includes("\x1b[1m\x1b[33mSessione"), "the label keeps its theme colours");
  const hover = renderLinkButtons([tab, chat], { x: 4, y: 2 });
  assert.ok(!/\x1b\[48;/.test(hover.rows[1]!));
  assert.ok(hover.rows[1]!.includes("\x1b[4m"), "the hovered link is underlined");
});

test("the sidebar follows the open tab: title and context come from the chat on screen, without waiting for the cache", () => {
  let viewed = "main";
  const per: Record<string, { title: string; tokens: number }> = { main: { title: "Principale", tokens: 1000 }, "chat:a": { title: "Analisi RAM", tokens: 90_000 } };
  const source = new SessionSidebarSource({ title: () => per[viewed]!.title, started: () => true, cwd: () => "/p", branch: async () => null,
    context: () => ({ tokens: per[viewed]!.tokens, window: 200_000 }), cost: () => 0, mcp: () => [], groups: () => [], refresh: () => {},
    viewed: () => viewed, now: () => 1000 });
  assert.equal(source.data().context?.tokens, 1000);
  assert.equal(source.data().title, "Principale");
  viewed = "chat:a";
  assert.equal(source.data().context?.tokens, 90_000);
  assert.equal(source.data().title, "Analisi RAM");
});
