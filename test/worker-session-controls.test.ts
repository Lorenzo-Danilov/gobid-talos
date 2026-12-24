import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { makeSink } from "../src/tui/repl.js";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { AgentEvent, ContentPart } from "../src/core/types.js";
import type { AgentSessionsScreen } from "../src/tui/agent-sessions-screen.js";

const theme = makeTheme({ accentColor: "cyan", mutedColor: "gray", prompt: "> " } as any);
const spawn = (review: ReviewStore, id: string) => review.sessions.record({ type: "kingdom", phase: "session",
  kingdomId: "team", sessionId: id, slug: id, state: "spawned", at: Date.now(), goal: `Task ${id}` });
interface Probe { active: boolean; buffer: string; cursor: number; agentSessions: AgentSessionsScreen;
  cols(): number; rows(): number; feed(text: string, flush?: boolean): void; render(): void; }

test("shared composer keeps per-session drafts, routes pasted multipart input and stop to selected worker", () => {
  const review = new ReviewStore();
  const sent: { id: string; text: string; parts: readonly ContentPart[]; immediate: boolean }[] = [];
  const stopped: string[] = [];
  const backgrounded: string[] = [];
  let main = 0;
  const ui = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null,
    hint: () => "", onSubmit: async () => { main++; }, onQuit: () => {},
    prepareQueuedInput: text => [{ type: "text", text }, { type: "image", mime: "image/png", data: "AA==" }],
    onSessionSubmit: (s, text, parts, immediate) => { sent.push({ id: s.id, text, parts, immediate }); return { ok: true }; },
    onSessionStop: s => { stopped.push(s.id); return { ok: true }; },
    onSessionBackground: s => { backgrounded.push(s.id); return { ok: true }; },
  });
  const p = ui as unknown as Probe;
  p.active = true; p.cols = () => 100; p.rows = () => 24;
  const write = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  try {
    spawn(review, "one"); spawn(review, "two");
    p.feed("draft-main\x1ba\x1b[B\r");
    assert.equal(p.buffer, "");
    p.feed("draft-one\x1ba\x1b[B\r");
    assert.equal(p.buffer, "");
    p.feed("\x1b[200~two\nmessage\x1b[201~\x1bs");
    assert.equal(sent.length, 1); assert.equal(sent[0]!.id, "two");
    assert.equal(sent[0]!.text, "two message"); assert.equal(sent[0]!.parts[1]!.type, "image");
    assert.equal(sent[0]!.immediate, true); assert.equal(main, 0);
    p.feed("\x1ba\x1b[A\r"); assert.equal(p.buffer, "draft-one");
    p.feed("\x02"); assert.deepEqual(backgrounded, ["two", "one"]);
    assert.equal(p.agentSessions.activeId, "one");
    p.feed("\x03\x03"); assert.deepEqual(stopped, ["one"]);
    p.feed("\x1ba\x1b[A\r"); assert.equal(p.buffer, "draft-main");
    p.feed("\x1ba\x1b[B\r"); assert.equal(p.buffer, "draft-one");
  } finally { ui.requestQuit(); stdout.write = write; }
});

test("worker events reuse main sink formatting, stream lazily and preserve output on resize", () => {
  const review = new ReviewStore();
  let sinks = 0;
  let revision = 0;
  review.sessions.conversations.configure((control, width, now) => {
    sinks++;
    return makeSink(theme, () => width, process.cwd(), {}, control, undefined, "session", undefined, undefined, now);
  }, () => revision);
  spawn(review, "one");
  const ui = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = ui as unknown as { active: boolean; contentColumns: number; showConversation(columns: number): { log: string[]; streamingRows: readonly string[] } };
  const show = (columns: number) => { probe.contentColumns = columns; const state = probe.showConversation(columns); return plainText([...state.log, ...state.streamingRows].join("\n")); };
  const events: AgentEvent[] = [
    { type: "turn_start", turn: 1 },
    { type: "user_message", id: "u", text: "User follow-up", at: 1 },
    { type: "text", delta: "# Heading\n\n**formatted** response\n\n```ts\nconst value = 7;\n```" },
  ];
  for (const event of events) review.recordActor("one", event);
  assert.equal(sinks, 0, "inactive workers do not format events eagerly");
  assert.equal(ui.viewAgent("one"), true);
  probe.active = true;
  const partial = show(80);
  assert.match(partial, /formatted/);
  assert.match(partial, /const value = 7/);
  assert.equal(sinks, 1);
  assert.equal(show(80), partial, "ticks reuse the same conversation");
  review.recordActor("one", { type: "done" });
  assert.match(show(80), /Heading/);
  assert.equal(sinks, 1, "new events use the existing main sink");
  const narrow = show(30);
  assert.equal(sinks, 2);
  revision++;
  assert.equal(show(30), narrow);
  assert.equal(sinks, 3, "theme changes invalidate cached formatting without dropping events");
  assert.match(narrow, /const value = 7/);
  assert.match(narrow, /User follow-up/);
  assert.ok(renderUserMessage("User follow-up", theme, 30).includes("User follow-up"));
  probe.active = false;
});

test("worker queue is editable, acknowledges once, resumes idle and never consumes the main queue", async () => {
  const review = new ReviewStore();
  const inboxes = new Map<string, import("../src/core/user-inbox.js").UserInbox>();
  const wakes: string[] = [];
  let main = 0;
  const ui = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null,
    hint: () => "", onSubmit: async () => { main++; }, onQuit: () => {},
    bindSessionInbox: (s, inbox) => { inboxes.set(s.id, inbox); return { ok: true }; },
    wakeSession: s => { wakes.push(s.id); return { ok: true }; }, onSessionStop: () => ({ ok: true }),
  });
  const p = ui as unknown as Probe;
  p.cols = () => 100; p.rows = () => 24;
  const write = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  const overrides: [object, PropertyKey, unknown][] = [
    [BottomInput, "supported", () => true], [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin],
  ];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  const running = ui.start();
  try {
    spawn(review, "one"); spawn(review, "two");
    (p as Probe & { running: boolean }).running = true;
    ui.userInbox.push("main only", "main-id");
    p.feed("\x1ba\x1b[B\r");
    const previewQueue = (p as unknown as { composerQueue: { inbox: unknown } }).composerQueue;
    p.render();
    p.feed("first\rsecond\r");
    assert.equal(inboxes.get("one"), previewQueue.inbox, "a preallocated preview queue is bound before delivery");
    const one = inboxes.get("one")!;
    assert.equal(one.pending, 2); assert.equal(ui.userInbox.pending, 1);
    p.feed("\x1b[A");
    assert.equal(p.buffer, "second", "up recalls only the last worker message");
    p.feed(" edited\r");
    p.feed("\x1bq"); assert.equal(one.pending, 0, "queue manager holds worker delivery");
    assert.equal(ui.userInbox.pending, 1, "worker manager does not hold main");
    p.feed("\x1b", true); assert.equal(one.pending, 2);
    let interruptions = 0;
    const unsubscribe = one.onImmediate!(() => { interruptions++; });
    p.feed("\x1bs");
    assert.equal(interruptions, 1);
    const delivered = one.drain();
    assert.deepEqual(delivered.map(m => m.parts[0]?.type === "text" ? m.parts[0].text : ""), ["first", "second edited"]);
    assert.equal(delivered[0]!.immediate, true);
    for (const message of delivered) review.recordActor("one", { type: "user_message", id: message.id,
      at: Date.now(), text: "expanded provider text" });
    assert.equal(one.pending, 0);
    p.feed("\x1b[A"); await new Promise(resolve => setTimeout(resolve, 90)); assert.equal(p.buffer, "second edited", "acknowledgement keeps user-facing text");
    p.feed("\x15\x1ba\x1b[B\rthird\r");
    assert.equal(inboxes.get("two")!.pending, 1); assert.equal(one.pending, 0);
    review.recordActor("two", { type: "kingdom", phase: "session", kingdomId: "team", sessionId: "two",
      slug: "two", state: "idle", at: Date.now(), goal: "Task two" });
    assert.equal(p.agentSessions.activeId, "two", "idle does not throw the user back to main");
    assert.equal(review.sessions.get("two")!.running, false);
    p.feed("follow-up\r"); assert.equal(wakes.at(-1), "two");
    assert.equal(main, 0);
    assert.equal(ui.userInbox.drain()[0]!.id, "main-id");
    unsubscribe();
  } finally {
    ui.requestQuit(); await running; stdout.write = write;
    overrides.forEach(([target, key], i) => { if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key); });
  }
});

test("worker ledger is independent from cumulative provider usage and compaction keeps transcript", () => {
  const review = new ReviewStore();
  spawn(review, "one");
  const ledger = { at: 1, model: "model", turn: 1, window: 100_000, reserve: 10_000, compactAt: 60_000,
    tokens: 30_000, fraction: 0.3, pressure: 0.5, cacheable: 0, volatile: 30_000, slices: [] };
  review.recordActor("one", { type: "context_window", ledger });
  review.recordActor("one", { type: "text", delta: "original conversation" });
  review.recordActor("one", { type: "turn_end", turn: 1, usage: { inputTokens: 800_000, outputTokens: 20_000 } });
  assert.equal(review.sessions.get("one")!.context?.tokens, 30_000);
  assert.equal(review.sessions.get("one")!.inputTokens, 800_000);
  assert.equal(review.sessions.get("main")!.context, undefined);
  review.recordActor("one", { type: "compacting" });
  assert.equal(review.sessions.get("one")!.compacting, true);
  review.recordActor("one", { type: "compacted", tokensBefore: 30_000, tokensAfter: 4_000 });
  assert.equal(review.sessions.get("one")!.compacting, false);
  assert.match(review.sessions.get("one")!.transcript.join("\n"), /original conversation/);
});
