import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PromptQueue } from "../src/tui/prompt-queue.js";
import { PromptQueueFile } from "../src/tui/prompt-queue-store.js";
import { QueueScreen, queuePreview } from "../src/tui/queue-screen.js";
import { ImageRegistry } from "../src/tui/image-attachments.js";
import { restoreQueuedInput } from "../src/tui/restore-queued-input.js";
import { pendingText } from "../src/core/user-inbox.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

test("team queue: requires three requests, ignores commands and never sends automatically", () => {
  const queue = new PromptQueue();
  queue.add("prima");
  queue.add("seconda");
  const command = queue.add("/model");
  const before = queue.items();
  assert.equal(queue.sendToTeam(), false);
  assert.equal(queue.items(), before);
  assert.doesNotMatch(queuePreview(queue, 80).join(""), /Alt\+T/);
  queue.add("terza");
  assert.deepEqual(queue.inbox.drain(), []);
  for (const width of [20, 40, 48, 64, 80, 120]) {
    const preview = queuePreview(queue, width);
    assert.ok(preview.length > 2 && preview.length <= 8);
    assert.ok(preview.every(line => terminalWidth(line) < width));
    assert.match(plainText(preview[1]!), /^ │  1  prima/);
    if (width >= 80) assert.match(plainText(preview.join("\n")), /Shift\+←.*Alt\+Q/);
  }
  assert.equal(queue.sendToTeam(), true);
  const arrivals = queue.inbox.drain();
  assert.equal(arrivals.length, 1);
  assert.equal(arrivals[0]!.immediate, true);
  assert.match(pendingText(arrivals[0]!), /team_engage/);
  assert.doesNotMatch(pendingText(arrivals[0]!), /\/model/);
  assert.deepEqual(queue.items().map(entry => entry.id), [command.id]);
  assert.match(queue.acknowledge(arrivals[0]!.id)!, /Richiesta 3 di 3\nterza/);
  assert.equal(queue.acknowledge(arrivals[0]!.id), undefined);
  assert.deepEqual(queue.inbox.drain(), []);
});

test("team queue: editing, reordering and deleting remain possible until one atomic delivery", () => {
  const queue = new PromptQueue();
  const first = queue.add("prima");
  const second = queue.add("seconda");
  const third = queue.add("terza");
  const removed = queue.add("eliminata");
  queue.paused = true;
  queue.held = true;
  let interrupts = 0;
  queue.inbox.onImmediate!(() => { interrupts++; });
  queue.sendToTeam();
  assert.equal(queue.length, 4, "original requests remain separately editable");
  assert.deepEqual(queue.inbox.drain(), []);
  assert.equal(queue.takeNext(), undefined);
  assert.equal(interrupts, 0);
  queue.update(second.id, "seconda corretta");
  queue.moveFirst(third.id);
  queue.remove(removed.id);
  const later = queue.add("nuova richiesta non inclusa");
  assert.deepEqual(queue.items().map(entry => entry.id), [third.id, first.id, second.id, later.id]);
  queue.held = false;
  assert.equal(interrupts, 1);
  const batch = queue.takeNext()!;
  assert.match(batch.text, /Richiesta 1 di 3\nterza[\s\S]*Richiesta 2 di 3\nprima[\s\S]*Richiesta 3 di 3\nseconda corretta/);
  assert.doesNotMatch(pendingText(batch), /eliminata|non inclusa/);
  assert.deepEqual(queue.items().map(entry => entry.id), [later.id]);
  assert.equal(queue.paused, true);
  assert.equal(queue.takeNext(), undefined);
  assert.deepEqual(queue.inbox.drain(), []);
});

test("team queue: individual delivery changes and slash edits detach only that request", () => {
  const queue = new PromptQueue();
  const individual = queue.add("individuale");
  const command = queue.add("poi comando");
  const delayed = queue.add("dopo");
  queue.add("resta al team");
  queue.sendToTeam();
  queue.sendNow(individual.id);
  queue.update(command.id, "/new");
  queue.setDelivery(delayed.id, "after-turn");
  const arrivals = queue.inbox.drain();
  assert.equal(arrivals.length, 2);
  assert.equal(pendingText(arrivals[0]!), "individuale");
  assert.match(pendingText(arrivals[1]!), /resta al team/);
  assert.doesNotMatch(pendingText(arrivals[1]!), /individuale|\/new|Richiesta 2/);
  assert.deepEqual(queue.items().map(entry => entry.text), ["/new", "dopo"]);
});

test("team queue: restart preserves each source, expanded paste and images, then resumes the whole group", () => {
  const base = mkdtempSync(join(tmpdir(), "talos-team-queue-"));
  const file = new PromptQueueFile(base, "team-chat");
  const images = new ImageRegistry();
  images.addData(Buffer.from("reference"), "image/png");
  const queue = new PromptQueue(text => [{ type: "text", text: text.replace("txt #1", "testo espanso completo") },
    ...images.imagePartsFor(text)], undefined, file);
  queue.add("prima txt #1 img #1");
  queue.add("seconda img #1");
  queue.add("terza");
  queue.sendToTeam();
  const restoredImages = new ImageRegistry();
  restoredImages.addData(Buffer.from("unrelated"), "image/png");
  const restored = new PromptQueue(text => [{ type: "text", text }, ...restoredImages.imagePartsFor(text)], undefined,
    file, entry => restoreQueuedInput(entry, restoredImages));
  assert.equal(restored.length, 3);
  assert.equal(restored.paused, true);
  assert.equal(restored.takeNext(), undefined);
  assert.deepEqual(restored.inbox.drain(), []);
  const first = restored.items()[0]!;
  restored.update(first.id, first.text + " corretta dopo il riavvio");
  restored.paused = false;
  const batch = restored.takeNext()!;
  assert.match(pendingText(batch), /testo espanso completo \[Image #2\] corretta dopo il riavvio/);
  assert.match(pendingText(batch), /seconda \[Image #3\]/);
  assert.match(pendingText(batch), /Richiesta 3 di 3/);
  assert.deepEqual(batch.parts.filter(part => part.type === "image").map(part => part.data),
    [Buffer.from("reference").toString("base64"), Buffer.from("reference").toString("base64")]);
  assert.equal(restored.length, 0);
  assert.equal(new PromptQueue(undefined, undefined, file).length, 0);
});

test("team queue screen: action appears at three requests and keeps the screen within bounds", () => {
  for (const shortcut of ["g", "alt-t"]) {
    const queue = new PromptQueue();
    queue.add("prima"); queue.add("seconda");
    const screen = new QueueScreen(queue, () => {});
    assert.doesNotMatch(screen.render(80, 24).join("\n"), /Invia al team/);
    assert.equal(screen.key("g", {}), undefined);
    assert.match(screen.render(100, 24).join("\n"), /almeno 3 richieste/);
    queue.add("terza");
    assert.match(screen.render(80, 24).join("\n"), /Invia al team le 3 richieste/);
    for (const width of [20, 48, 80, 120]) for (const height of [8, 16, 24]) {
      const lines = screen.render(width, height);
      assert.ok(lines.length <= height);
      assert.ok(lines.every(line => terminalWidth(line) < width));
    }
    assert.equal(shortcut === "g" ? screen.key("g", {}) : screen.key("t", { name: "t", meta: true }), "close");
    assert.equal(queue.inbox.drain().length, 1);
  }
});
