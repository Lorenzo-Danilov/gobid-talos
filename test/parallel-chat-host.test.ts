import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Harness } from "../src/core/bootstrap.js";
import type { SessionSummary } from "../src/core/session.js";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { ParallelChatHost } from "../src/tui/parallel-chat-host.js";
import { closeChat, handleChatKey, handleChatLink, type ChatNavigation } from "../src/tui/parallel-chat-wiring.js";
import { bindChatControls, sendWorker, stopWorker, deleteWorker } from "../src/tui/session-controls.js";
import type { EventSink } from "../src/core/types.js";

const tick = () => new Promise(resolve => setImmediate(resolve));

function fakeHarness(id: string, name: string | null, extra: Record<string, unknown> = {}): Harness {
  let disposed = 0;
  return {
    session: { id, name }, config: { cwd: "/p", model: "anthropic/claude", sessionDir: "/sessions", permMode: "normal" },
    env: {}, fsRoots: [], projectTrusted: true, setModel() {}, deps: (confirm: unknown) => ({ confirm }),
    dispose: () => { disposed++; }, get disposed() { return disposed; }, ...extra,
  } as unknown as Harness;
}

function setup() {
  const sessions = new AgentSessions();
  const main = fakeHarness("main-session", "Ridisegno", { workspaceSession: { peers: () => [{ sessionId: "busy-elsewhere" }] } });
  const created: Harness[] = [];
  const turns: { input: unknown; sink: EventSink; signal: AbortSignal; finish(): void; deps: Record<string, unknown> }[] = [];
  let viewed = "main";
  const saved: SessionSummary[] = [
    { id: "main-session", name: "Ridisegno", updatedAt: 1, messages: 4, preview: "" },
    { id: "old", name: null, updatedAt: 2, messages: 3, preview: "Sidebar col cielo" },
    { id: "busy-elsewhere", name: "Altro terminale", updatedAt: 3, messages: 2, preview: "" },
    { id: "empty", name: null, updatedAt: 4, messages: 0, preview: "" },
  ];
  const host = new ParallelChatHost({
    main: () => main, sessions: () => sessions, activeId: () => viewed,
    mainState: () => ({ running: false, preview: "" }),
    confirm: async () => true, refresh: () => {},
    listSaved: () => saved,
    factory: async options => { const h = fakeHarness(options?.sessionId ?? `new-${created.length + 1}`, options?.sessionId ? "Ripresa" : null); created.push(h); return h; },
    runTurn: (deps, input, sink, signal) => new Promise<void>(resolve => {
      turns.push({ input, sink, signal, deps: deps as unknown as Record<string, unknown>, finish: resolve });
      signal.addEventListener("abort", () => resolve());
    }),
  });
  const nav: ChatNavigation = {
    host: () => host,
    view: id => { if (id !== "main" && !sessions.get(id)?.live) return false; viewed = id; return true; },
    viewed: () => viewed, notify: () => {},
  };
  return { sessions, host, created, turns, nav, viewed: () => viewed };
}

test("new chats open a separate harness in the same folder, show up as chat sessions and are reachable by link and Alt+digit", async () => {
  const { sessions, host, created, nav, viewed } = setup();
  await handleChatLink(nav, "talos-chat:new");
  assert.equal(created.length, 1);
  const chat = host.chats.list()[0]!;
  assert.equal(viewed(), chat.id);
  assert.equal(sessions.get(chat.id)?.chat, true);
  assert.deepEqual(host.ids(), ["main", chat.id]);
  assert.ok(handleChatKey(nav, 0));
  assert.equal(viewed(), "main");
  assert.ok(handleChatKey(nav, 1));
  assert.equal(viewed(), chat.id);
  assert.equal(handleChatKey(nav, 5), false);
  const data = host.sidebar();
  assert.deepEqual(data.open.map(item => [item.id, item.active, item.main ?? false]), [["main", false, true], [chat.id, true, false]]);
  assert.deepEqual(data.saved.map(item => [item.id, item.title]), [["old", "Sidebar col cielo"]]);
});

test("the composer of a chat view sends to the parallel chat, records its events and stop/delete reach it", async () => {
  const { sessions, host, turns, nav } = setup();
  await handleChatLink(nav, "talos-chat:new");
  const chat = host.chats.list()[0]!;
  bindChatControls({ send: (id, value) => host.chats.send(id, value), stop: id => host.chats.stop(id), close: id => host.close(id) });
  try {
    const session = sessions.get(chat.id)!;
    assert.deepEqual(sendWorker(session, "/compact", [], false).ok, false);
    assert.deepEqual(sendWorker(session, "scrivi i test", [], false), { ok: true });
    assert.equal(turns[0]!.input, "scrivi i test");
    assert.ok(turns[0]!.deps["inputMessage"]);
    turns[0]!.sink({ type: "turn_start", turn: 1 });
    turns[0]!.sink({ type: "text", delta: "Fatto." });
    assert.equal(sessions.get(chat.id)!.running, true);
    assert.deepEqual(stopWorker(sessions.get(chat.id)!), { ok: true });
    await tick();
    assert.equal(sessions.get(chat.id)!.running, false);
    assert.equal(host.chats.get(chat.id)!.state, "idle");
    assert.deepEqual(deleteWorker(sessions.get(chat.id)!), { ok: true });
    assert.equal(host.chats.size, 0);
  } finally { bindChatControls(undefined); }
});

test("a reply that ends while the chat is on screen is not left unread; resuming the main session just shows it", async () => {
  const { host, turns, nav, viewed } = setup();
  await handleChatLink(nav, "talos-chat:resume:old");
  const chat = host.chats.list()[0]!;
  assert.equal(chat.title, "Ripresa");
  assert.equal(viewed(), chat.id);
  host.chats.send(chat.id, "continua");
  turns[0]!.finish(); await tick();
  assert.equal(host.chats.get(chat.id)!.state, "idle");
  handleChatKey(nav, 0);
  host.chats.send(chat.id, "ancora");
  turns[1]!.finish(); await tick();
  assert.equal(host.chats.get(chat.id)!.state, "done");
  await handleChatLink(nav, "talos-chat:resume:main-session");
  assert.equal(viewed(), "main");
  assert.equal(host.chats.size, 1);
  host.dispose();
  assert.equal(host.chats.size, 0);
});

test("closing a chat tab stops it, removes the tab and moves the view to a neighbour; the main chat cannot be closed", async () => {
  const { sessions, host, created, nav, viewed } = setup();
  await handleChatLink(nav, "talos-chat:new");
  await handleChatLink(nav, "talos-chat:new");
  const [first, second] = host.chats.list();
  assert.equal(viewed(), second!.id);
  await handleChatLink(nav, "talos-chat:close:" + encodeURIComponent(second!.id));
  assert.equal(host.chats.get(second!.id), undefined);
  assert.equal(sessions.get(second!.id), undefined, "the tab is gone");
  assert.equal(viewed(), first!.id, "the view moves to the neighbour tab");
  assert.equal((created[1] as unknown as { disposed: number }).disposed, 1, "its harness is disposed");
  assert.equal(closeChat(nav, "main"), false);
  assert.ok(closeChat(nav, first!.id));
  assert.equal(viewed(), "main");
  assert.deepEqual(host.ids(), ["main"]);
});

test("a resumed chat shows its saved conversation once, before the new turns, at any width", async () => {
  const review = new ReviewStore(), sessions = review.sessions;
  const history = [{ role: "user", text: "perche' la RAM sale?" }, { role: "assistant", text: "Per la cache dei layout." }];
  const chain = history.map((message, index) => ({ id: "n" + index, message: { role: message.role, content: [{ type: "text", text: message.text }] } }));
  const main = fakeHarness("main-session", "Principale");
  const host = new ParallelChatHost({
    main: () => main, sessions: () => sessions, activeId: () => "main", mainState: () => ({ running: false, preview: "" }),
    confirm: async () => true, refresh: () => {}, listSaved: () => [],
    factory: async options => fakeHarness(options?.sessionId ?? "new", "Analisi RAM", options?.sessionId
      ? { session: { id: options.sessionId, name: "Analisi RAM", head: "n1", nodeChain: () => chain } } : {}),
    replay: (session, control) => { for (const node of session.nodeChain()) control.write((node.message.content[0] as { text: string }).text); },
  });
  sessions.conversations.configure(buffer => (event => { if (event.type === "turn_start") buffer.write("[nuovo giro]"); }));
  const ui = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = ui as unknown as { active: boolean; showConversation(columns: number): { log: string[] } };
  const lines = (id: string, width: number): string[] => { ui.viewAgent(id); probe.active = true; const { log } = probe.showConversation(width); probe.active = false; return log; };
  const chat = await host.resume("old-ram");
  assert.ok(chat !== "main");
  const id = (chat as { id: string }).id;
  assert.deepEqual(lines(id, 80), ["perche' la RAM sale?", "Per la cache dei layout."]);
  sessions.record({ type: "turn_start", turn: 1 }, Date.now(), id);
  chain.push({ id: "n2", message: { role: "user", content: [{ type: "text", text: "e adesso?" }] } });
  assert.deepEqual(lines(id, 40), ["perche' la RAM sale?", "Per la cache dei layout.", "[nuovo giro]"]);
  assert.ok(host.harnessFor(id));
  host.close(id);
  assert.equal(host.harnessFor(id), undefined);
  const fresh = await host.create();
  assert.equal(lines(fresh.id, 80).length, 0, "a new chat has no history");
});

test("a message sent to another chat reaches it once, even when the composer already prepared its text", () => {
  const sent: unknown[] = [];
  bindChatControls({ send: (_id, value) => { sent.push(value); return { ok: true }; }, stop: () => ({ ok: true }), close: () => true });
  try {
    const sessions = new AgentSessions();
    sessions.openChat("chat:a", "A");
    const parts = [{ type: "text" as const, text: "ciao" }];
    assert.ok(sendWorker(sessions.get("chat:a")!, "ciao", parts, false).ok);
    assert.deepEqual(sent, [parts]);
  } finally { bindChatControls(undefined); }
});
