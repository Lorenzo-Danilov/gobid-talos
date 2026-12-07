import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdout } from "node:process";
import { createWorkerSession } from "../src/gobidgroup/worker-session.js";
import { createWorkerInbox, kingdomLive } from "../src/gobidgroup/kingdom-live.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { AgentEvent } from "../src/core/types.js";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { AgentSessionsScreen } from "../src/tui/agent-sessions-screen.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { PromptQueue } from "../src/tui/prompt-queue.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { deleteWorker } from "../src/tui/session-controls.js";
import { plainText } from "../src/tui/terminal-text.js";

const spawn = (store: AgentSessions, id: string) => store.record({ type: "kingdom", phase: "session",
  kingdomId: "deletion", slug: id, sessionId: id, state: "spawned", at: Date.now(), goal: `Task ${id}` });
const lifecycle = (store: AgentSessions, id: string, state: "idle" | "despawned") => store.record({ type: "kingdom", phase: "session",
  kingdomId: "deletion", slug: id, sessionId: id, state, at: Date.now(), goal: `Task ${id}` });

function worker(t: TestContext, retain: boolean | "queued" = "queued") {
  const cwd = mkdtempSync(join(tmpdir(), "talos-session-close-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_CTX_LEARN: "0" };
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "session-close");
  const parent = new AbortController(), controller = new AbortController();
  const binding = createWorkerInbox(), events: AgentEvent[] = [];
  let calls = 0;
  const runtime = createWorkerSession({ kingdomId: "deletion", slug: "one", sessionId: session.id,
    goal: "Check", parentSignal: parent.signal, controller, retain, binding,
    deps: { config, env, session, tools: new ToolRegistry(), confirm: async () => true,
      provider: { id: "fake", models: [], async complete() {
        calls++;
        return { text: "Verificato.", toolCalls: [], stopReason: "end" };
      } } }, sink: event => events.push(event) });
  t.after(() => { kingdomLive.clear("deletion"); rmSync(cwd, { recursive: true, force: true }); });
  return { runtime, binding, parent, controller, session, events, calls: () => calls };
}

async function untilClosed(): Promise<void> {
  for (let i = 0; i < 200 && kingdomLive.reachable("deletion", "one"); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(kingdomLive.reachable("deletion", "one"), false);
}

test("CLI retention closes a completed worker, releases its listeners and context, without stopping main", t => {
  const h = worker(t);
  assert.equal(getEventListeners(h.parent.signal, "abort").length, 1);
  h.runtime.finish();
  assert.equal(kingdomLive.reachable("deletion", "one"), false);
  assert.equal(kingdomLive.contextSource("deletion", "one"), undefined);
  assert.equal(getEventListeners(h.parent.signal, "abort").length, 0);
  assert.equal(h.parent.signal.aborted, false);
  assert.equal(h.events.filter(e => e.type === "kingdom" && e.phase === "session" && e.state === "despawned").length, 1);
  assert.equal(h.events.some(e => e.type === "kingdom" && e.phase === "session" && e.state === "idle"), false);
  h.runtime.finish();
  assert.equal(h.events.length, 1, "cleanup is idempotent");
});

test("CLI retention preserves paused user input, reads it once on resume, then despawns", async t => {
  const h = worker(t);
  const queue = new PromptQueue();
  queue.paused = true;
  queue.add("Follow-up", "during-turn", undefined, "follow-up");
  kingdomLive.bindInbox("deletion", "one", queue.inbox);
  h.runtime.finish();
  assert.equal(kingdomLive.reachable("deletion", "one"), true);
  assert.equal(h.calls(), 0);
  assert.equal(h.binding.inbox.queued, 1);
  queue.paused = false;
  kingdomLive.wake("deletion", "one");
  await untilClosed();
  assert.equal(h.calls(), 1);
  assert.equal(h.events.filter(e => e.type === "user_message" && e.id === "follow-up").length, 1);
  assert.equal(h.parent.signal.aborted, false);
});

test("removing the last held message releases an otherwise finished CLI worker", t => {
  const h = worker(t);
  const queue = new PromptQueue();
  queue.held = true;
  const entry = queue.add("Pending", "during-turn");
  kingdomLive.bindInbox("deletion", "one", queue.inbox);
  h.runtime.finish();
  assert.equal(kingdomLive.reachable("deletion", "one"), true);
  queue.remove(entry.id);
  queue.held = false;
  kingdomLive.wake("deletion", "one");
  assert.equal(kingdomLive.reachable("deletion", "one"), false);
});

for (const idle of [false, true]) test(`manual deletion releases an ${idle ? "idle" : "active"} worker and not its sibling`, t => {
  const h = worker(t, true);
  const sibling = createWorkerInbox();
  kingdomLive.register("deletion", "two", sibling.inbox);
  if (idle) h.runtime.finish();
  h.binding.inbox.push("discard me");
  h.binding.inbox.requestCompact?.();
  const store = new AgentSessions();
  spawn(store, "one");
  assert.equal(deleteWorker(store.get("one")!).ok, true);
  assert.equal(h.controller.signal.aborted, true);
  assert.equal(h.parent.signal.aborted, false);
  assert.equal(kingdomLive.reachable("deletion", "two"), true);
  assert.equal(h.binding.inbox.queued, 0);
  assert.equal(h.binding.inbox.pendingCompactions, 0);
  assert.equal(deleteWorker(store.get("main")!).ok, false);
});

test("deleted sessions cannot be recreated by late lifecycle, usage or provider events", () => {
  const store = new AgentSessions();
  spawn(store, "one");
  store.record({ type: "text", delta: "Private worker transcript" }, Date.now(), "one");
  assert.equal(store.delete("one"), true);
  spawn(store, "one");
  store.record({ type: "turn_start", turn: 3 }, Date.now(), "one");
  store.record({ type: "usage", persisted: true, record: { id: "late", sessionId: "one", actor: "one",
    providerId: "fake", model: "fake/model", at: Date.now(), usage: { inputTokens: 100, outputTokens: 2 } } });
  assert.equal(store.get("one"), undefined);
  assert.equal(store.conversations.layout("one", 80), undefined);
  assert.equal(store.get("main")?.inputTokens, 0);
  assert.equal(store.delete("main"), false);
});

interface Probe {
  active: boolean; buffer: string; cursor: number; agentSessions: AgentSessionsScreen;
  workerQueues: Map<string, PromptQueue>; sessionDrafts: Map<string, unknown>; queueEditor: unknown;
  cols(): number; rows(): number; feed(text: string, flush?: boolean): void; render(): void;
}
function uiFixture() {
  const review = new ReviewStore(), deleted: string[] = [];
  const ui = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null,
    hint: () => "", onSubmit: async () => {}, onQuit: () => {},
    bindSessionInbox: () => ({ ok: true }),
    onSessionDelete: session => { deleted.push(session.id); return { ok: true }; } });
  const p = ui as unknown as Probe;
  p.active = true; p.cols = () => 100; p.rows = () => 24;
  return { ui, p, review, deleted };
}

test("visible delete control confirms active removal, restores main draft and cleans only the selected session", () => {
  const { ui, p, review, deleted } = uiFixture();
  const original = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  try {
    spawn(review.sessions, "one"); spawn(review.sessions, "two");
    p.feed("main draft\x1ba\x1b[B\rworker draft");
    const queue = p.workerQueues.get("one")!;
    queue.add("discard", "during-turn");
    p.feed("\x1ba");
    assert.match(plainText(p.agentSessions.preview(100).join("\n")), /\[(?:Canc|Del):/);
    p.feed("\x1b[3~");
    assert.deepEqual(deleted, []);
    assert.match(plainText(p.agentSessions.preview(100).join("\n")), /conferm|confirm/);
    p.feed("\x1b[3~");
    assert.deepEqual(deleted, ["one"]);
    assert.equal(p.agentSessions.activeId, "main");
    assert.equal(p.buffer, "main draft");
    assert.equal(queue.length, 0);
    assert.equal(p.workerQueues.has("one"), false);
    assert.equal(p.sessionDrafts.has("one"), false);
    assert.equal(review.sessions.get("two")?.live, true);
    p.feed("\x1ba\x1b[3~\x1b[3~");
    assert.deepEqual(deleted, ["one"], "main cannot be removed");
    lifecycle(review.sessions, "two", "idle");
    p.feed("\x1b[B\x1b[3~");
    assert.deepEqual(deleted, ["one", "two"], "idle removal needs only one press");
  } finally { ui.requestQuit(); review.sessions.conversations.reset(); stdout.write = original; }
});

test("despawn during queue editing returns to main without leaking worker text or queue", () => {
  const { ui, p, review } = uiFixture();
  const original = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  try {
    spawn(review.sessions, "one");
    p.feed("main draft\x1ba\x1b[B\r");
    const queue = p.workerQueues.get("one")!;
    const entry = queue.add("queued edit", "during-turn");
    p.feed("\x1bq");
    (p as Probe & { editQueuedMessage(id: string): void }).editQueuedMessage(entry.id);
    assert.ok(p.queueEditor);
    lifecycle(review.sessions, "one", "despawned"); p.render();
    assert.equal(p.queueEditor, null);
    assert.equal(p.agentSessions.activeId, "main");
    assert.equal(p.buffer, "main draft");
    assert.equal(queue.length, 0);
    assert.equal(p.workerQueues.size, 0);
    assert.equal(review.sessions.hasAgents, false);
  } finally { ui.requestQuit(); review.sessions.conversations.reset(); stdout.write = original; }
});
