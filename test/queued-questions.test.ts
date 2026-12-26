import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { QueuedQuestions } from "../src/tui/queued-questions.js";
import { QUESTION_CHAT, QUESTION_SKIPPED } from "../src/core/user-input.js";
import { getLanguage, setLanguage, SUPPORTED_LANGUAGES } from "../src/tui/i18n.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

function fixture() {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null,
    hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; buffer: string; cursor: number; histIdx: number;
    questions: QueuedQuestions; render(): void; feed(text: string, flush?: boolean): void;
    cols(): number; rows(): number; layout(): { lines: string[]; cursorRow: number; cursorCol: number } };
  probe.active = true; probe.render = () => {}; probe.cols = () => 100; probe.rows = () => 30;
  probe.buffer = "bozza img #1"; probe.cursor = 5; probe.histIdx = 2;
  return { input, probe };
}

test("a queued question opens at once; hiding and Alt+Up keep the composer untouched", async () => {
  const { input, probe } = fixture();
  const answer = input.queueQuestion("Quale pagina?", ["README", "Sito"]);
  assert.equal(probe.questions.focused, true);
  assert.match(plainText(probe.layout().lines.join("\n")), /Talos chiede[^]*Quale pagina\?[^]*README[^]*Sito/);
  probe.feed("\x1b[1;3B");
  assert.equal(probe.questions.focused, false);
  assert.match(plainText(probe.layout().lines.join("\n")), /1 domanda[^]*Alt\+↑/);
  probe.feed(" continua\x1b[1;2D");
  assert.equal(probe.questions.focused, false);
  const draft = probe.buffer, cursor = probe.cursor;
  probe.feed("\x1b[1;3A");
  assert.equal(probe.questions.focused, true);
  probe.feed("\x1b[B\r");
  assert.equal(await answer, "Sito");
  assert.equal(probe.buffer, draft); assert.equal(probe.cursor, cursor); assert.equal(probe.histIdx, 2);
  assert.equal(probe.questions.count, 0);
});

test("Other supports pasted text, hiding and reopening without altering either draft", async () => {
  const { input, probe } = fixture();
  const answer = input.queueQuestion("Scelta?", ["A", "B"]);
  probe.feed("\x1b[B\x1b[B\x1b[200~Una\nrisposta\x1b[201~");
  probe.feed("\x1b[1;3B");
  assert.equal(probe.questions.focused, false);
  probe.feed("x");
  const draft = probe.buffer;
  probe.feed("\x1b[1;3A\r");
  assert.equal(await answer, "Una risposta");
  assert.equal(probe.buffer, draft);
});

test("skip, cancellation and shutdown settle pending promises without selecting a default", async () => {
  const q = new QueuedQuestions(() => {});
  const controller = new AbortController();
  const first = q.enqueue("first", ["default"]);
  const second = q.enqueue("second", [], controller.signal);
  q.open(); q.key("\x1d", { ctrl: true, name: "]" });
  assert.equal(await first, QUESTION_SKIPPED); assert.equal(q.count, 1); assert.equal(q.focused, true);
  controller.abort(); assert.equal(await second, null); assert.equal(q.count, 0);
  const third = q.enqueue("third"); q.open(); q.clear(); assert.equal(await third, null);
  assert.equal(q.focused, false);
});

test("Delete skips only the open question, including an unfinished Other answer", async () => {
  for (const freeText of [false, true]) {
    const { input, probe } = fixture();
    const first = input.queueQuestion("first", ["default"]);
    const second = input.queueQuestion("second", ["keep"]);
    if (freeText) probe.feed("\x1b[200~unfinished answer\x1b[201~");
    probe.feed("\x1b[3~");
    assert.equal(probe.questions.count, 1);
    assert.equal(probe.questions.focused, true);
    assert.equal(await first, QUESTION_SKIPPED);
    assert.equal(probe.buffer, "bozza img #1");
    assert.equal(probe.cursor, 5);
    assert.equal(probe.histIdx, 2);
    probe.feed("\r");
    assert.equal(await second, "keep");
  }
});

test("Delete still edits the main draft while a question is closed", async () => {
  const { input, probe } = fixture();
  const answer = input.queueQuestion("pending", ["answer"]);
  probe.feed("\x1b[1;3B\x1b[3~");
  assert.equal(probe.buffer, "bozzaimg #1");
  assert.equal(probe.cursor, 5);
  assert.equal(probe.questions.count, 1);
  assert.equal(probe.questions.focused, false);
  probe.feed("\x1b[1;3A\r");
  assert.equal(await answer, "answer");
});

test("empty Other is not submitted and escape preserves the question", async () => {
  const q = new QueuedQuestions(() => {});
  const pending = q.enqueue("free text");
  q.open(); q.key("", { name: "return" }); assert.equal(q.count, 1);
  q.key("", { name: "escape" }); assert.equal(q.count, 1); assert.equal(q.focused, false);
  q.open(); q.paste("risposta"); q.key("", { name: "return" }); assert.equal(await pending, "risposta");
});

test("long questions stay within terminal bounds and all languages retain navigable choices", async () => {
  const original = getLanguage();
  try {
    for (const language of SUPPORTED_LANGUAGES) {
      setLanguage(language);
      for (const columns of [20, 40, 80, 160]) {
        const q = new QueuedQuestions(() => {});
        const answer = q.enqueue("A long question ".repeat(30), ["A long option ".repeat(20), "Second option"]);
        q.open(); q.key("", { name: "down" });
        const view = q.render(columns, 12);
        assert.ok(view.lines.length <= 12);
        for (const row of view.lines) assert.ok(terminalWidth(row) < columns);
        assert.ok(view.cursorRow < view.lines.length); assert.ok(view.cursorCol < columns);
        assert.match(plainText(view.lines.join("\n")).replace(/[│╭╮╰╯─↕↑↓]/g, " ").replace(/\s+/g, " "), /Second option/);
        q.key("", { name: "return" }); assert.equal(await answer, "Second option");
      }
    }
  } finally { setLanguage(original); }
});


test("mouse focuses queued questions and selects wrapped options without submitting", async () => {
  const q = new QueuedQuestions(() => {});
  let settled = false;
  const answer = q.enqueue("Choose", ["First", "Second long option that wraps over several rows"]);
  void answer.then(() => { settled = true; });
  q.hide();
  q.render(26, 20);
  q.click(1);
  assert.equal(q.focused, true);
  const view = q.render(26, 20);
  const row = view.lines.findIndex(line => plainText(line).includes("Second"));
  assert.ok(row > 0);
  q.click(row + 1);
  await Promise.resolve();
  assert.equal(settled, false);
  q.key("", { name: "return" });
  assert.equal(await answer, "Second long option that wraps over several rows");
});

test("every question always offers Other, Skip and Chat about this after the model options", async () => {
  for (const options of [[], ["A", "B", "C"]]) {
    const q = new QueuedQuestions(() => {});
    const skipped = q.enqueue("Quale?", options);
    q.open();
    const text = plainText(q.render(80, 30).lines.join("\n"));
    const n = options.length;
    assert.match(text, new RegExp(`${n + 1}\\. Altro[^]*${n + 2}\\. Salta[^]*${n + 3}\\. Parlane in chat`));
    for (let i = 0; i <= n; i++) q.key("", { name: "down" });
    q.key("", { name: "return" });
    assert.equal(await skipped, QUESTION_SKIPPED);
    const chat = q.enqueue("Quale?", options);
    const second = q.enqueue("Poi?");
    q.open(); q.key("", { name: "up" }); q.key("", { name: "return" });
    assert.equal(await chat, QUESTION_CHAT);
    assert.equal(q.focused, false); assert.equal(q.count, 1);
    q.clear(); assert.equal(await second, null);
  }
});

test("left and right move between pending questions and answers go to the one shown", async () => {
  const q = new QueuedQuestions(() => {});
  const first = q.enqueue("Prima domanda", ["uno"]);
  const second = q.enqueue("Seconda domanda", ["due"]);
  const third = q.enqueue("Terza domanda", ["tre"]);
  q.open();
  assert.match(plainText(q.render(80, 30).lines.join("\n")), /Domanda 1 di 3[^]*Prima domanda/);
  q.key("", { name: "right" }); q.key("", { name: "right" }); q.key("", { name: "right" });
  assert.match(plainText(q.render(80, 30).lines.join("\n")), /Domanda 3 di 3[^]*Terza domanda/);
  q.key("", { name: "left" });
  q.key("", { name: "return" });
  assert.equal(await second, "due");
  assert.equal(q.focused, true);
  assert.match(plainText(q.render(80, 30).lines.join("\n")), /Domanda 2 di 2[^]*Terza domanda/);
  q.key("", { name: "down" }); q.paste("testo"); q.key("", { name: "left" });
  assert.equal(q.position, 1, "while typing Other the arrows move the cursor");
  q.key("", { name: "return" });
  assert.equal(await third, "testo");
  assert.doesNotMatch(plainText(q.render(80, 30).lines.join("\n")), /Domanda \d di/);
  q.key("", { name: "return" });
  assert.equal(await first, "uno");
});

test("a question can take several answers, ticked with space or a click", async () => {
  const q = new QueuedQuestions(() => {}), press = (name: string) => q.key("", { name });
  const answer = q.enqueue("Quali lingue?", ["Italiano", "Inglese", "Tedesco"], undefined, true);
  q.open(); q.key(" ", { name: "space" }); press("down"); press("down"); q.key(" ", { name: "space" });
  const lines = q.render(100, 30).lines.map(plainText), shown = lines.join("\n");
  assert.match(shown, /1\. \[x\] Italiano[^]*2\. \[ \] Inglese[^]*› 3\. \[x\] Tedesco/); assert.match(shown, /Spazio segna/); assert.doesNotMatch(shown, /\[.\] (Altro|Salta)/);
  q.click(lines.findIndex(line => line.includes("Inglese"))); q.render(100, 30); q.click(lines.findIndex(line => line.includes("Italiano")));
  press("return"); assert.equal(await answer, "Inglese; Tedesco");
  const mixed = q.enqueue("Quali?", ["A", "B"], undefined, true); q.open(); q.key(" ", { name: "space" }); q.paste("anche C"); press("return"); assert.equal(await mixed, "A; anche C");
  const plain = q.enqueue("Quali?", ["A", "B"], undefined, true); q.open(); press("down"); press("return"); assert.equal(await plain, "B");
  const skipped = q.enqueue("Quali?", ["A", "B"], undefined, true); q.open(); q.key(" ", { name: "space" }); press("delete"); assert.equal(await skipped, QUESTION_SKIPPED);
});
