import { plainText } from "../src/tui/terminal-text.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { PromptQueue } from "../src/tui/prompt-queue.js";
import { QueueScreen, queuePreview } from "../src/tui/queue-screen.js";
import { BottomInput, type BottomInputHandlers } from "../src/tui/bottom-input.js";
import type { TerminalScreen } from "../src/tui/terminal-screen.js";
import { terminalWidth } from "../src/tui/terminal-text.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";

test("live command policy permits inspection but blocks mutations and unknown commands", () => {
  for (const line of ["/", "/usage", "/help", "/bg bg20", "/ctx status", "/context explain"]) assert.equal(liveCommandAllowed(line), true, line);
  for (const line of ["/new", "/model", "/compact", "/context reset", "/ctx pin secret", "/unknown", "/skill:foo"]) assert.equal(liveCommandAllowed(line), false, line);
});

test("TUI: slash commands during work use a separate handler, never the prompt inbox", async () => {
  const turn = deferred(), command = deferred();
  const prompts: string[] = [], commands: string[] = [];
  const { p, input } = fixture(async line => { prompts.push(line); if (line === "work") await turn.promise; }, {
    onCommandDuringRun: async line => { commands.push(line); await command.promise; },
  });
  p.feed("work\r"); await settle();
  const abort = p.runAbort;
  p.feed("  /usage\r"); await settle();
  assert.deepEqual(commands, ["/usage"]);
  assert.deepEqual(prompts, ["work"]);
  assert.equal(p.queue.length, 0);
  assert.deepEqual(input.userInbox.drain(), []);
  assert.equal(p.runAbort, abort);
  assert.equal(abort.signal.aborted, false);
  p.feed("next\r");
  turn.resolve(); await settle();
  assert.deepEqual(prompts, ["work"], "the next prompt waits for the command panel to close");
  command.resolve(); await settle(); await settle();
  assert.deepEqual(prompts, ["work", "next"]);
});

test("TUI: a missing live-command handler never sends slash text as a prompt", async () => {
  const { p, input } = fixture(async () => { assert.fail("must not submit"); });
  p.running = true;
  p.feed("/model\x1bs"); await settle();
  assert.equal(p.queue.length, 0);
  assert.deepEqual(input.userInbox.drain(), []);
  assert.equal(p.running, true);
});

test("TUI: command failures and concurrent slash attempts do not finish or abort the agent", async () => {
  const gate = deferred();
  const commands: string[] = [];
  const { p } = fixture(async () => { assert.fail("no prompt turn"); }, {
    onCommandDuringRun: async line => { commands.push(line); await gate.promise; throw new Error("command failed"); },
  });
  p.running = true;
  const abort = p.runAbort = new AbortController();
  p.feed("/usage\r"); await settle();
  p.feed("/context\r"); await settle();
  assert.deepEqual(commands, ["/usage"]);
  assert.equal(p.buffer, "/context");
  gate.resolve(); await settle();
  assert.equal(p.running, true);
  assert.equal(p.runAbort, abort);
  assert.equal(abort.signal.aborted, false);
  assert.equal(p.queue.length, 0);
});

test("queue: edit, delete and reorder preserve identity and never deliver twice", () => {
  const q = new PromptQueue();
  const first = q.add("prima");
  const second = q.add("seconda");
  const third = q.add("terza");
  q.update(second.id, "seconda corretta");
  q.remove(first.id);
  q.move(third.id, -1);
  assert.equal(q.get(second.id)?.queuedAt, second.queuedAt);
  assert.deepEqual(q.items().map(e => e.text), ["terza", "seconda corretta"]);
  assert.deepEqual(q.inbox.drain(), [], "default waits until the current turn ends");
  assert.equal(q.takeNext()?.id, third.id);
  assert.equal(q.takeNext()?.text, "seconda corretta");
  assert.equal(q.takeNext(), undefined);
  assert.equal(q.update(second.id, "troppo tardi"), false);
});

test("queue: recallLast estrae solo il messaggio piu recente e lo rende non consegnabile", () => {
  const q = new PromptQueue();
  const first = q.add("prima");
  const second = q.add("seconda", "during-turn");
  const recalled = q.recallLast();
  assert.equal(recalled?.id, second.id);
  assert.equal(recalled?.text, "seconda");
  assert.deepEqual(q.items().map(entry => entry.id), [first.id]);
  assert.equal(q.get(second.id), undefined);
  assert.equal(q.takeNext()?.id, first.id);
  assert.equal(q.takeNext(), undefined);
});

test("queue: safe-boundary delivery shares edits, pause and management locks", () => {
  const q = new PromptQueue();
  const later = q.add("dopo");
  const now = q.add("correzione", "during-turn");
  q.held = true;
  assert.equal(q.inbox.pending, 0);
  assert.deepEqual(q.inbox.drain(), []);
  assert.equal(q.takeNext(), undefined);
  q.update(now.id, "correzione aggiornata");
  q.held = false;
  q.paused = true;
  assert.deepEqual(q.inbox.drain(), []);
  q.paused = false;
  assert.equal(q.inbox.pending, 1);
  assert.deepEqual(q.inbox.drain().map(e => e.id), [now.id]);
  assert.equal(q.acknowledge(now.id), "correzione aggiornata");
  assert.equal(q.acknowledge(now.id), undefined);
  assert.deepEqual(q.inbox.drain(), []);
  assert.equal(q.takeNext()?.id, later.id);
});

test("queue: attachments follow the edited text and invalid edits preserve the original", () => {
  const q = new PromptQueue(text => {
    if (text.includes("missing")) throw new Error("Allegato mancante");
    return [{ type: "text", text: text.replace("txt #1", "testo completo") },
      ...(text.includes("img #1") ? [{ type: "image" as const, mime: "image/png", data: "bytes" }] : [])];
  });
  const entry = q.add("txt #1 img #1", "during-turn");
  assert.equal(entry.parts.length, 2);
  assert.throws(() => q.update(entry.id, "missing"));
  assert.equal(q.get(entry.id)?.text, "txt #1 img #1");
  q.update(entry.id, "solo txt #1");
  const received = q.inbox.drain()[0]!;
  assert.deepEqual(received.parts, [{ type: "text", text: "solo testo completo" }]);
  assert.equal(q.acknowledge(entry.id), "solo txt #1");
});

test("queue: slash commands cannot be injected into the model", () => {
  const q = new PromptQueue();
  const cmd = q.add("/model");
  assert.equal(q.setDelivery(cmd.id, "during-turn"), false);
  const edited = q.add("correzione", "during-turn");
  q.update(edited.id, "/new");
  assert.equal(q.get(edited.id)?.delivery, "after-turn");
  assert.deepEqual(q.inbox.drain(), []);
});

interface Probe {
  active: boolean; buffer: string; cursor: number; running: boolean; queue: PromptQueue;
  screen: TerminalScreen | null; runAbort: AbortController;
  render(): void; feed(s: string): void; layout(): { lines: string[] }; log: string[];
}
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; }
function fixture(submit: BottomInputHandlers["onSubmit"], options: Partial<BottomInputHandlers> = {}) {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: submit, onQuit: () => {}, ...options });
  const probe = input as unknown as Probe;
  probe.active = true;
  probe.render = () => {};
  return { input, p: probe };
}

test("TUI: Tab delivers automatically when idle and queued messages resume after the active turn", async () => {
  const sent: string[] = [];
  const gate = deferred();
  const { p } = fixture(async line => { sent.push(line); if (line === "attivo") await gate.promise; });
  p.feed("messaggio accodato\t");
  await settle();
  assert.deepEqual(sent, ["messaggio accodato"]);
  assert.equal(p.queue.length, 0);
  p.feed("attivo\rsecondo messaggio\t");
  await settle();
  assert.equal(p.buffer, "");
  assert.equal(p.queue.items()[0]?.text, "secondo messaggio");
  assert.equal(p.queue.items()[0]?.delivery, "after-turn");
  assert.equal(p.queue.paused, false);
  assert.deepEqual(sent, ["messaggio accodato", "attivo"]);
  p.feed("\t");
  assert.ok(p.screen instanceof QueueScreen);
  p.feed("\t");
  assert.equal(p.screen, null);
  assert.equal(p.queue.length, 1);
  assert.deepEqual(sent, ["messaggio accodato", "attivo"]);
  gate.resolve();
  await settle();
  assert.deepEqual(sent, ["messaggio accodato", "attivo", "secondo messaggio"]);
  assert.equal(p.queue.length, 0);
});

test("TUI: queue opens during a run; editing outlives the response and restores the draft", async () => {
  const gate = deferred();
  const sent: string[] = [];
  const { p } = fixture(async line => { sent.push(line); if (line === "prima") await gate.promise; });
  p.feed("prima\rseconda\tbozza privata");
  await settle();
  assert.deepEqual(sent, ["prima"]);
  assert.equal(p.queue.length, 1);
  assert.equal(p.queue.items()[0]?.delivery, "after-turn");
  assert.match(plainText(p.layout().lines.join("\n")), /•  Messaggi in coda.*\n │  1  seconda/);
  assert.equal(p.log.join(""), "", "pending messages do not become chat history");
  p.feed("\x1b[1;2D");
  assert.equal(p.buffer, "seconda");
  p.feed("\x15seconda modificata");
  gate.resolve();
  await settle();
  assert.deepEqual(sent, ["prima"], "finishing while editing must not submit the old text");
  p.feed("\r");
  assert.equal(p.buffer, "bozza privata");
  assert.ok(p.screen);
  p.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(sent, ["prima", "seconda modificata"]);
  assert.equal(p.queue.length, 0);
});

test("TUI: Freccia su richiama nell input soltanto l ultimo messaggio in coda", () => {
  const { p } = fixture(async () => {});
  p.running = true;
  p.feed("prima\rseconda\r");
  assert.deepEqual(p.queue.items().map(entry => entry.text), ["prima", "seconda"]);

  p.feed("\x1b[A");
  assert.equal(p.buffer, "seconda");
  assert.deepEqual(p.queue.items().map(entry => entry.text), ["prima"]);

  p.feed("\x1b[A");
  assert.equal(p.buffer, "seconda");
  assert.deepEqual(p.queue.items().map(entry => entry.text), ["prima"]);

  p.feed("\x15seconda modificata\r");
  assert.equal(p.buffer, "");
  assert.deepEqual(p.queue.items().map(entry => entry.text), ["prima", "seconda modificata"]);
});

test("TUI: cancelled editing restores original, incoming questions preserve both drafts", async () => {
  const { p, input } = fixture(async () => {});
  p.running = true;
  p.feed("originale\rbozza");
  p.feed("\x1bq\r\x15modifica non salvata");
  const answer = input.promptInput("Conferma ambiente");
  p.feed("test\r");
  assert.equal(await answer, "test");
  assert.equal(p.buffer, "modifica non salvata");
  p.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(p.buffer, "bozza");
  assert.equal(p.queue.items()[0]?.text, "originale");
  assert.equal(p.queue.held, true);
  p.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(p.queue.held, false);
});

test("TUI: /queue is immediate, deletion and manual delivery do not start a second turn", () => {
  const sent: string[] = [];
  const { p, input } = fixture(async line => { sent.push(line); });
  p.running = true;
  p.feed("da eliminare\rcorrezione\r/queue\r");
  assert.equal(p.queue.length, 2);
  assert.ok(p.screen);
  p.feed("\x1b[3~");
  p.feed("s");
  assert.equal(p.screen, null);
  assert.deepEqual(sent, []);
  const arrival = input.userInbox.drain()[0]!;
  assert.equal(input.acceptQueuedMessage(arrival.id), "correzione");
  assert.equal(p.queue.length, 0);
  assert.deepEqual(input.userInbox.drain(), []);
});

test("TUI: stopping retains pending messages and resume delivers only once", async () => {
  const gate = deferred();
  const sent: string[] = [];
  const { p } = fixture(async (line, signal, queued) => {
    sent.push(`${line}:${Boolean(queued)}`);
    if (line === "attivo") { signal.addEventListener("abort", gate.resolve); await gate.promise; }
  });
  p.feed("attivo\rprossimo\r");
  await settle();
  p.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(p.queue.length, 1);
  assert.equal(p.queue.paused, true);
  assert.deepEqual(sent, ["attivo:false"]);
  const composer = p as unknown as { buffer: string; cursor: number };
  assert.equal(composer.buffer, "attivo");
  composer.buffer = ""; composer.cursor = 0;
  p.feed("/queue\rp\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(sent, ["attivo:false", "prossimo:true"]);
});

test("queue screen: selection follows reorder, full text is readable, narrow layouts fit", () => {
  const q = new PromptQueue();
  q.add("primo");
  const second = q.add("secondo con testo completo\nsu due righe 日本語");
  const screen = new QueueScreen(q, () => {});
  screen.key("", { name: "down" });
  screen.key("", { name: "up", shift: true });
  assert.equal(q.items()[0]?.id, second.id);
  assert.match(screen.render(90, 24).join("\n"), /su due righe 日本語/);
  for (const width of [20, 40, 80, 160]) for (const height of [8, 16, 24]) {
    const lines = screen.render(width, height);
    assert.ok(lines.length <= height);
    for (const line of [...lines, ...queuePreview(q, width)]) assert.ok(terminalWidth(line) < width);
  }
});

test("TUI: a rejected turn preserves later messages in pause", async () => {
  const review = new ReviewStore();
  const { p } = fixture(async () => { throw new Error("provider non disponibile"); }, { review });
  p.feed("prima\rda conservare\r");
  await settle();
  assert.equal(p.running, false);
  assert.equal(p.queue.items()[0]?.text, "da conservare");
  assert.equal(p.queue.paused, true);
  assert.doesNotMatch(p.log.join("\n"), /provider non disponibile/);
  assert.match(p.layout().lines.join("\n"), /provider non disponibile/);
  assert.match(review.entries().at(-1)?.output ?? "", /provider non disponibile/);
});

test("queue screen: pages expose the end of a long message", () => {
  const q = new PromptQueue();
  q.add(Array.from({ length: 60 }, (_, i) => `riga ${i + 1}`).join("\n"));
  const screen = new QueueScreen(q, () => {});
  screen.render(80, 24);
  for (let i = 0; i < 30; i++) { screen.key("", { name: "pagedown" }); screen.render(80, 24); }
  assert.match(screen.render(80, 24).join("\n"), /riga 60/);
});

test("Invia subito bypasses pause for the selected message only and waits for the editor to close", () => {
  const q = new PromptQueue();
  q.add("dopo");
  q.add("durante", "during-turn");
  const urgent = q.add("subito");
  q.paused = true;
  q.held = true;
  let interrupts = 0;
  const unsubscribe = q.inbox.onImmediate!(() => { interrupts++; });
  q.sendNow(urgent.id);
  assert.equal(interrupts, 0);
  assert.equal(q.inbox.pending, 0);
  q.held = false;
  assert.equal(interrupts, 1);
  assert.deepEqual(q.inbox.drain().map(e => [e.text, e.immediate]), [["subito", true]]);
  assert.equal(q.paused, true);
  assert.equal(q.takeNext(), undefined);
  unsubscribe();
  q.sendNow(q.items()[0]!.id);
  q.paused = true;
  assert.deepEqual(q.inbox.drain(), []);
  assert.equal(q.takeNext(), undefined);
});

for (const shortcut of ["\x1bs", "\x1b\r", "\x1b[13;3u", "\x1b[27;3;13~", "\x1b[13;5u", "\x1b[27;5;13~"]) {
  test(`TUI: immediate shortcut ${JSON.stringify(shortcut)} sends the draft without stopping the run`, () => {
    const { p, input } = fixture(async () => {});
    p.running = true;
    p.runAbort = new AbortController();
    p.feed("dopo\tcorrezione" + shortcut);
    assert.equal(p.runAbort.signal.aborted, false);
    assert.equal(p.buffer, "");
    assert.deepEqual(input.userInbox.drain().map(e => e.parts), [[{ type: "text", text: "correzione" }]]);
    assert.equal(p.queue.items()[0]!.text, "dopo");
  });
}

test("TUI: edit and send now submits the updated message and restores the unsent draft", () => {
  const { p, input } = fixture(async () => {});
  p.running = true;
  p.feed("vecchio\rbozza\x1bq\r\x15correzione\x1bs");
  assert.equal(p.buffer, "bozza");
  assert.equal(p.screen, null);
  const arrival = input.userInbox.drain()[0]!;
  assert.equal(input.acceptQueuedMessage(arrival.id), "correzione");
  assert.equal(arrival.immediate, true);
});

for (const shortcut of ["\x1bt", "\x1bqg", "\x1bq\x1bt"]) {
  test(`TUI: team shortcut ${JSON.stringify(shortcut)} sends the queue together and preserves the draft`, () => {
    const { p, input } = fixture(async () => {});
    p.running = true;
    p.runAbort = new AbortController();
    p.feed("prima\rseconda\rterza\rbozza privata" + shortcut);
    assert.equal(p.buffer, "bozza privata");
    assert.equal(p.screen, null);
    assert.equal(p.runAbort.signal.aborted, false);
    const arrivals = input.userInbox.drain();
    assert.equal(arrivals.length, 1);
    assert.equal(arrivals[0]!.immediate, true);
    assert.match(input.acceptQueuedMessage(arrivals[0]!.id)!, /implementa tutte le 3 richieste/);
    assert.equal(p.queue.length, 0);
  });
}

test("TUI: team dispatch starts one turn from an idle paused queue; editing and questions block the shortcut", async () => {
  const sent: string[] = [];
  const { p, input } = fixture(async line => { sent.push(line); });
  p.queue.paused = true;
  p.queue.add("prima"); p.queue.add("seconda"); p.queue.add("terza");
  p.feed("bozza\x1bq\r\x15prima corretta\x1bt");
  assert.equal(p.queue.items()[0]!.text, "prima", "unsaved edit does not dispatch the group");
  p.feed("\r\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  const answer = input.promptInput("Ambiente?");
  p.feed("test\x1bt\r");
  assert.equal(await answer, "test");
  assert.equal(p.queue.length, 3);
  p.feed("\x1bt");
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /prima corretta[\s\S]*seconda[\s\S]*terza/);
  assert.equal(p.buffer, "bozza");
  assert.equal(p.queue.length, 0);
});
