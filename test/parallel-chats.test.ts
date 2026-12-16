import { test } from "node:test";
import assert from "node:assert/strict";
import { ParallelChats, chatIdFor, isChatId, type ChatConfirm, type ChatEngine } from "../src/tui/parallel-chats.js";
import type { AgentEvent, EventSink } from "../src/core/types.js";

interface Turn { readonly input: string; readonly sink: EventSink; readonly signal: AbortSignal; readonly confirm: ChatConfirm; finish(error?: Error): void }

function fakeOpen() {
  const turns: Turn[] = [];
  let created = 0;
  const open = async (sessionId?: string): Promise<ChatEngine> => {
    const id = sessionId ?? `s${++created}`;
    let title: string | null = sessionId ? `Saved ${sessionId}` : null;
    return {
      sessionId: id,
      title: () => title,
      run: (input, sink, signal, confirm) => new Promise<void>((resolve, reject) => {
        title ??= String(input).slice(0, 20);
        turns.push({ input: String(input), sink, signal, confirm, finish: error => error ? reject(error) : resolve() });
        signal.addEventListener("abort", () => resolve());
      }),
    };
  };
  return { turns, open };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test("a new chat runs in parallel, shows its progress and ends as an unread reply", async () => {
  const { turns, open } = fakeOpen();
  const events: AgentEvent[] = [];
  let changes = 0;
  const chats = new ParallelChats({ open, confirm: async () => true, onEvent: (_chat, event) => events.push(event), onChange: () => changes++ });
  const chat = await chats.open();
  assert.equal(chat.id, chatIdFor("s1"));
  assert.ok(isChatId(chat.id));
  assert.equal(chat.state, "idle");
  assert.deepEqual(chats.send(chat.id, "Rifai i test della sidebar"), { ok: true });
  assert.equal(chats.get(chat.id)!.state, "running");
  assert.equal(chats.get(chat.id)!.title, "Rifai i test della sidebar");
  turns[0]!.sink({ type: "tool_call", call: { type: "tool_call", id: "1", name: "bash", input: { command: "bun test" } } });
  assert.equal(chats.get(chat.id)!.preview, "bash bun test");
  turns[0]!.sink({ type: "text", delta: "Fatto.\n\n**Tutti i test passano.**" });
  assert.equal(chats.get(chat.id)!.preview, "Tutti i test passano.");
  turns[0]!.finish(); await tick();
  assert.equal(chats.get(chat.id)!.state, "done");
  assert.equal(chats.get(chat.id)!.title, "Rifai i test della s");
  assert.equal(events.length, 2);
  assert.ok(changes > 3);
  chats.markSeen(chat.id);
  assert.equal(chats.get(chat.id)!.state, "idle");
});

test("messages sent while a turn runs are queued and run in order", async () => {
  const { turns, open } = fakeOpen();
  const chats = new ParallelChats({ open, confirm: async () => true });
  const chat = await chats.open();
  chats.send(chat.id, "uno"); chats.send(chat.id, "due"); chats.send(chat.id, "tre");
  assert.equal(chats.get(chat.id)!.queued, 2);
  turns[0]!.finish(); await tick();
  assert.deepEqual(turns.map(turn => turn.input), ["uno", "due"]);
  assert.equal(chats.get(chat.id)!.queued, 1);
  turns[1]!.finish(); await tick(); turns[2]!.finish(); await tick();
  assert.deepEqual(turns.map(turn => turn.input), ["uno", "due", "tre"]);
  assert.equal(chats.get(chat.id)!.state, "done");
});

test("permission requests mark the chat as waiting and carry the chat to the prompt", async () => {
  const { turns, open } = fakeOpen();
  let release!: (value: boolean) => void;
  const asked: string[] = [];
  const chats = new ParallelChats({ open, confirm: (chat, action) => { asked.push(`${chat.id} ${action}`); return new Promise(resolve => { release = resolve; }); } });
  const chat = await chats.open();
  chats.send(chat.id, "deploy");
  const answer = turns[0]!.confirm("bash", "npm publish");
  await tick();
  assert.equal(chats.get(chat.id)!.state, "waiting");
  assert.deepEqual(asked, [`${chat.id} bash`]);
  release(false);
  assert.equal(await answer, false);
  assert.equal(chats.get(chat.id)!.state, "running");
});

test("stop drops the queue, errors stay visible, resumed chats are not opened twice and close disposes", async () => {
  const { turns, open } = fakeOpen();
  const chats = new ParallelChats({ open, confirm: async () => true });
  const chat = await chats.open();
  chats.send(chat.id, "a"); chats.send(chat.id, "b");
  assert.deepEqual(chats.stop(chat.id), { ok: true });
  await tick();
  assert.equal(turns.length, 1);
  assert.equal(chats.get(chat.id)!.state, "idle");
  assert.deepEqual(chats.stop(chat.id), { ok: false, error: "idle" });
  chats.send(chat.id, "c");
  turns[1]!.finish(new Error("rete giù")); await tick();
  assert.equal(chats.get(chat.id)!.state, "error");
  assert.match(chats.get(chat.id)!.preview, /rete giù/);
  const saved = await chats.open("abc");
  assert.equal(saved.title, "Saved abc");
  assert.equal(await chats.open("abc"), saved);
  assert.ok(chats.has("abc"));
  assert.equal(chats.size, 2);
  assert.ok(chats.close(saved.id));
  assert.equal(chats.size, 1);
  assert.equal(chats.close(saved.id), false);
});
