import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PromptQueue } from "../src/tui/prompt-queue.js";
import { PromptQueueFile, recoverableQueue } from "../src/tui/prompt-queue-store.js";
import { ImageRegistry } from "../src/tui/image-attachments.js";
import { restoreQueuedInput } from "../src/tui/restore-queued-input.js";
import { Session } from "../src/core/session.js";
import { BottomInput } from "../src/tui/bottom-input.js";

const fixture = () => {
  const base = mkdtempSync(join(tmpdir(), "talos-saved-queue-"));
  return { base, file: new PromptQueueFile(base, "chat") };
};

test("queue is saved on every change; restart preserves edits, ordering and delivery, in pause", () => {
  const { base, file } = fixture();
  const q = new PromptQueue(undefined, undefined, file);
  const first = q.add("prima");
  const second = q.add("seconda", "during-turn");
  const removed = q.add("eliminata");
  q.update(second.id, "seconda modificata");
  q.moveFirst(second.id);
  q.remove(removed.id);
  assert.deepEqual(file.load()!.entries.map(e => e.text), ["seconda modificata", "prima"]);
  const recovered = new PromptQueue(undefined, undefined, new PromptQueueFile(base, "chat"));
  assert.equal(recovered.paused, true);
  assert.deepEqual(recovered.items().map(e => e.id), [second.id, first.id]);
  assert.deepEqual(recovered.inbox.drain(), []);
  assert.equal(recovered.takeNext(), undefined);
  recovered.sendNow(second.id);
  assert.deepEqual(recovered.inbox.drain().map(e => e.id), [second.id]);
  const again = new PromptQueue(undefined, undefined, file);
  assert.deepEqual(again.items().map(e => e.id), [first.id], "delivered and deleted items never return");
  assert.notEqual(again.add("nuova").id, first.id);
  assert.equal(new PromptQueue(undefined, undefined, new PromptQueueFile(base, "other-chat")).length, 0);
});

test("recallLast aggiorna subito la coda persistita", () => {
  const { file } = fixture();
  const queue = new PromptQueue(undefined, undefined, file);
  queue.add("prima");
  const last = queue.add("da modificare");

  assert.equal(queue.recallLast()?.id, last.id);
  assert.deepEqual(file.load()!.entries.map(entry => entry.text), ["prima"]);
});

test("restored immediate delivery waits for an explicit action", () => {
  const { file } = fixture();
  const q = new PromptQueue(undefined, undefined, file);
  q.add("urgente", "immediate");
  const restored = new PromptQueue(undefined, undefined, file);
  let interrupted = false;
  restored.inbox.onImmediate!(() => { interrupted = true; });
  assert.equal(interrupted, false);
  assert.equal(restored.inbox.pending, 0);
  assert.equal(restored.takeNext(), undefined);
  restored.sendNow(restored.items()[0]!.id);
  assert.equal(interrupted, true);
});

test("pasted text and images survive restart, can be edited, and do not bind to new attachment IDs", () => {
  const { file } = fixture();
  const original = new ImageRegistry();
  original.addData(Buffer.from("image-one"), "image/png");
  const fullText = "contenuto incollato\n".repeat(100);
  const q = new PromptQueue(text => [{ type: "text", text: text.replace("txt #1", fullText) }, ...original.imagePartsFor(text)], undefined, file);
  q.add("leggi txt #1 e img #1");
  const restoredImages = new ImageRegistry();
  restoredImages.addData(Buffer.from("different"), "image/png");
  const restored = new PromptQueue(text => [{ type: "text", text }, ...restoredImages.imagePartsFor(text)], undefined,
    file, entry => restoreQueuedInput(entry, restoredImages));
  const item = restored.items()[0]!;
  assert.match(item.text, /contenuto incollato/);
  assert.doesNotMatch(item.text, /txt #1|img #1/);
  assert.match(item.text, /\[Image #2\]/);
  restored.update(item.id, item.text + " e correggi");
  restored.sendNow(item.id);
  const delivered = restored.inbox.drain()[0]!;
  assert.equal(delivered.parts.find(p => p.type === "image")?.data, Buffer.from("image-one").toString("base64"));
  assert.match((delivered.parts[0] as { text: string }).text, /e correggi/);
});

test("normal startup recovers the last orphaned queue, never a queue owned by a running process", () => {
  const { base, file } = fixture();
  Session.create(base, "chat").append({ role: "user", content: [{ type: "text", text: "attivo" }] });
  new PromptQueue(undefined, undefined, file).add("in attesa");
  assert.equal(recoverableQueue(base, () => false), "chat");
  assert.equal(recoverableQueue(base, () => true), undefined);
  const q = new PromptQueue(undefined, undefined, file);
  q.remove(q.items()[0]!.id);
  assert.equal(recoverableQueue(base, () => false), undefined);
});

test("unreadable persisted queue is reported and not overwritten; write failure retains prompts in memory", () => {
  const { base, file } = fixture();
  new PromptQueue(undefined, undefined, file).add("salvata");
  const path = join(base, "queues/chat.json");
  writeFileSync(path, "{incompleto");
  const q = new PromptQueue(undefined, undefined, file);
  assert.match(q.storageError, /recuperare i messaggi in attesa/);
  q.add("nuova");
  assert.equal(readFileSync(path, "utf8"), "{incompleto");
  const unsaved = new PromptQueue(undefined, undefined, { load: () => undefined, save: () => { throw new Error("disco pieno"); } });
  unsaved.add("da conservare");
  assert.equal(unsaved.length, 1);
  assert.match(unsaved.storageError, /non sono stati salvati.*disco pieno/);
});

test("TUI: a paused recovered queue permits commands and stays with its chat across /new and /resume", async () => {
  const { base, file } = fixture();
  new PromptQueue(undefined, undefined, file).add("richiesta della prima chat");
  let chat = "chat";
  const commands: string[] = [];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "",
    queuePersistence: () => new PromptQueueFile(base, chat), onQuit: () => {},
    onSubmit: async line => {
      commands.push(line);
      if (line === "/new" || line === "/resume chat") {
        chat = line === "/new" ? "second" : "chat";
        input.restoreQueue();
      }
    } });
  const probe = input as unknown as { active: boolean; running: boolean; queue: PromptQueue; feed(text: string): void; render(): void };
  probe.active = true; probe.render = () => {};
  assert.equal(probe.queue.paused, true);
  probe.feed("/help\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(commands, ["/help"]);
  assert.equal(probe.queue.length, 1);
  probe.feed("/new\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(probe.queue.length, 0);
  probe.running = true; probe.feed("richiesta della seconda chat\r"); probe.running = false;
  probe.feed("/resume chat\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(probe.queue.items().map(e => e.text), ["richiesta della prima chat"]);
  assert.equal(probe.queue.paused, true);
  assert.deepEqual(new PromptQueueFile(base, "second").load()!.entries.map(e => e.text), ["richiesta della seconda chat"]);
});

for (const action of ["\r", "nuovo prompt\r", "\x1bs", "\x1bqs"]) {
  test(`TUI: /resume followed by ${JSON.stringify(action)} delivers saved requests instead of remaining paused`, async () => {
    const { base, file } = fixture();
    const saved = new PromptQueue(undefined, undefined, file);
    saved.add("prima salvata"); saved.add("seconda salvata");
    let chat = "empty-chat";
    const delivered: string[] = [];
    const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "",
      queuePersistence: () => new PromptQueueFile(base, chat), onQuit: () => {},
      onSubmit: async line => {
        if (line === "/resume chat") { chat = "chat"; input.restoreQueue(); }
        else delivered.push(line);
      } });
    const probe = input as unknown as { active: boolean; running: boolean; queue: PromptQueue;
      feed(text: string): void; render(): void; layout(): { lines: string[] } };
    probe.active = true; probe.render = () => {};
    probe.feed("/resume chat\r");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(probe.running, false);
    assert.equal(probe.queue.paused, true);
    assert.deepEqual(delivered, [], "opening a session alone never starts the queue");
    assert.match(probe.layout().lines.join("\n"), /Invio riprende/);
    probe.feed(action);
    await new Promise(resolve => setImmediate(resolve));
    if (action.includes("s")) {
      assert.deepEqual(delivered, ["prima salvata"]);
      assert.equal(probe.queue.paused, true);
      assert.equal(probe.queue.length, 1);
    } else {
      assert.deepEqual(delivered, ["prima salvata", "seconda salvata", ...(action.startsWith("nuovo") ? ["nuovo prompt"] : [])]);
      assert.equal(probe.queue.length, 0);
    }
    probe.feed("altro prompt\r");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(delivered.at(-1), "altro prompt");
    assert.equal(delivered.filter(text => text === "prima salvata").length, 1);
    assert.equal(probe.queue.length, 0);
    assert.equal(new PromptQueue(undefined, undefined, file).length, 0);
  });
}
