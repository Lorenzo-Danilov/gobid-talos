import { test } from "node:test";
import assert from "node:assert/strict";
import type { TuiTheme } from "../src/tui/branding.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { ReviewScreen, reviewText } from "../src/tui/review-screen.js";
import { reviewDetailLines } from "../src/tui/review-detail.js";
import { fitLine, plainText, terminalWidth, wrapText } from "../src/tui/terminal-text.js";
import { buildTerminalHeader, buildStatusLine } from "../src/tui/status-line.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TerminalScreen } from "../src/tui/terminal-screen.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const context = () => ({ cwd: "C:/projects/progetto-cliente", model: "provider/modello", permissions: "normale", sessionId: "demo" });
function fixture(): ReviewStore {
  const store = new ReviewStore();
  store.begin("Migliora l'interfaccia del cliente");
  for (let i = 0; i < 30; i++) {
    store.record({ type: "tool_call", call: { type: "tool_call", id: String(i), name: "bash", input: { command: `comando ${i}` } } }, 100 + i);
    store.record({ type: "tool_result", result: { type: "tool_result", callId: String(i), isError: i === 3,
      output: i === 3 ? "Errore ricercabile\nstack completo" : Array.from({ length: 90 }, (_, j) => `risultato ${i} riga ${j}`).join("\n") } }, 1000 + i);
  }
  return store;
}
const frame = (screen: ReviewScreen, width = 100, height = 24) => plainText(screen.render(width, height).join("\n"));

test("review: il riepilogo guida ai problemi e conserva i dettagli della sessione", () => {
  const screen = new ReviewScreen(fixture(), () => theme, context);
  assert.match(frame(screen), /Revisione/);
  assert.match(frame(screen), /Esamina i problemi/);
  assert.match(frame(screen), /cambia sezione/);
  assert.doesNotMatch(frame(screen), /provider\/modello/);
  screen.key("i", {});
  assert.match(frame(screen), /provider\/modello/);
  screen.key("", { name: "return" });
  assert.match(frame(screen), /comando 3/);
  assert.doesNotMatch(frame(screen), /comando 2\b/);
  screen.key("", { name: "return" });
  assert.match(frame(screen), /stack completo/);
  assert.match(frame(screen), /cambia dettaglio/);
});

test("review: Invio porta ai confronti quando ci sono modifiche senza errori", () => {
  const store = new ReviewStore();
  store.begin("Aggiorna file");
  store.record({ type: "tool_call", call: { type: "tool_call", id: "edit", name: "edit_file",
    input: { path: "file.ts", old_string: "prima", new_string: "dopo" } } });
  store.record({ type: "tool_result", result: { type: "tool_result", callId: "edit", isError: false, output: "ok" } });
  const screen = new ReviewScreen(store, () => theme, context);
  assert.match(frame(screen), /Controlla le modifiche/);
  screen.key("", { name: "return" });
  assert.match(frame(screen), /file.ts/);
  screen.key("", { name: "return" });
  assert.match(frame(screen), /\[Confronto\]/);
  assert.match(frame(screen), /prima/);
  assert.match(frame(screen), /dopo/);
});

test("review: ricerca vuota spiega come recuperare l'elenco", () => {
  const screen = new ReviewScreen(fixture(), () => theme, context, "attivita");
  screen.key("/", {});
  screen.paste("inesistente");
  assert.match(frame(screen), /Cerca: inesistente/);
  assert.match(frame(screen), /0 risultati/);
  screen.key("", { name: "return" });
  assert.match(frame(screen), /Nessun risultato/);
  screen.key("", { name: "escape" });
  assert.match(frame(screen), /comando 0/);
});

test("review screen: ricerca, selezione e dettaglio non aprono tutti i risultati", () => {
  const screen = new ReviewScreen(fixture(), () => theme, context, "attivita");
  assert.doesNotMatch(frame(screen), /risultato 0 riga 0/);
  screen.key("/", {});
  screen.paste("Errore ricercabile");
  screen.key("", { name: "return" });
  assert.match(frame(screen), /1–1\/1/);
  screen.key("", { name: "return" });
  assert.match(frame(screen), /stack completo/);
  screen.key("", { name: "tab" });
  assert.match(frame(screen), /comando 3/);
  screen.key("", { name: "escape" });
  assert.doesNotMatch(frame(screen), /stack completo/);
  assert.equal(screen.key("", { ctrl: true, name: "r" }), "close");
});

test("review screen: scorre fino all'ultima riga e torna all'elenco selezionato", () => {
  const screen = new ReviewScreen(fixture(), () => theme, context, "attivita");
  frame(screen);
  screen.key("", { name: "return" });
  frame(screen);
  screen.key("", { name: "end" });
  assert.match(frame(screen), /risultato 0 riga 89/);
  screen.key("", { name: "escape" });
  screen.key("", { name: "end" });
  assert.match(frame(screen), /comando 29/);
});

test("review screen: l'arrivo di eventi non sposta la selezione del cliente", () => {
  const store = fixture();
  const screen = new ReviewScreen(store, () => theme, context, "attivita");
  frame(screen);
  screen.key("", { name: "down" });
  store.record({ type: "error", message: "errore nuovo" });
  frame(screen);
  screen.key("", { name: "return" });
  assert.match(frame(screen), /risultato 1 riga 0/);
});

test("review screen: ogni riga e pannello resta entro il viewport, anche in resize", () => {
  for (const width of [16, 32, 48, 80, 100, 140]) {
    for (const height of [5, 12, 24, 40]) {
      const screen = new ReviewScreen(fixture(), () => theme, context);
      for (const section of ["1", "2", "3", "4", "5"]) {
        screen.key(section, {});
        for (const detail of [false, true]) {
          if (detail) screen.key("", { name: "return" });
          const rows = screen.render(width, height);
          assert.equal(rows.length, height, `${width}x${height}`);
          for (const row of rows) assert.ok(terminalWidth(row) < width, `${width}: ${plainText(row)}`);
        }
      }
    }
  }
});

test("terminal text: celle CJK, combining, link e sequenze ANSI ostili", () => {
  assert.equal(terminalWidth("你好 e\u0301"), 6);
  assert.equal(terminalWidth("\x1b[31m你好\x1b[0m"), 4);
  assert.equal(plainText("prima\x1b[2J\x1b[10;10H\x1b]0;evil\x07dopo"), "primadopo");
  const link = "\x1b]8;;https://example.test\x1b\\testo molto lungo\x1b]8;;\x1b\\";
  assert.ok(terminalWidth(fitLine(link, 8)) <= 8);
  assert.match(fitLine(link, 8), /\x1b\]8;;\x1b\\$/);
  assert.deepEqual(wrapText("你好abcd", 4), ["你好", "abcd"]);
});

test("review detail: output e contenuti completi senza eseguire ANSI esterno", () => {
  const store = fixture();
  store.record({ type: "tool_call", call: { type: "tool_call", id: "edit", name: "edit_file", input: { path: "file.ts", old_string: "prima", new_string: "nuovo" } } });
  store.record({ type: "tool_result", result: { type: "tool_result", callId: "edit", isError: false, output: "\x1b[2Jok" } });
  const entry = store.entries().at(-1)!;
  assert.doesNotMatch(reviewDetailLines(entry, "output", 50, theme).join("\n"), /\x1b\[2J/);
  assert.match(reviewDetailLines(entry, "before", 50, theme).join("\n"), /prima/);
  assert.match(reviewDetailLines(entry, "after", 50, theme).join("\n"), /nuovo/);
  assert.match(reviewDetailLines(entry, "diff", 50, theme).join("\n"), /Frammento/);
});

test("testata e status: path lunghi non nascondono i permessi o sforano", () => {
  for (const width of [24, 48, 80, 120]) {
    const data = { width, cwd: "C:/progetto/" + "lungo".repeat(40), model: "provider/" + "model".repeat(40), permissions: "auto" };
    const header = buildTerminalHeader(data, theme);
    assert.ok(header.every(line => terminalWidth(line) < width));
    assert.match(header.join("\n"), /Revisione automatica/);
    assert.ok(terminalWidth(buildStatusLine(data, theme, { order: ["model"] })) < width);
  }
});

test("review fallback: elenco e dettaglio via comandi, senza istruzioni tastiera", () => {
  const store = fixture();
  const list = reviewText(store, context(), theme, 80, "problemi");
  assert.match(list, /comando 3/);
  assert.doesNotMatch(list, /Invio|↑↓/);
  const entry = store.entries()[3]!;
  assert.match(reviewText(store, context(), theme, 80, entry.id), /stack completo/);
});

interface Probe {
  active: boolean;
  buffer: string;
  cursor: number;
  scrollOffset: number;
  running: boolean;
  runAbort: AbortController;
  queue: string[];
  screen: TerminalScreen | null;
  readonly screenVisible: boolean;
  render(): void;
  feed(s: string): void;
  submit(): void;
  rows(): number;
  layout(): { lines: string[]; cursorRow: number; inputRows: number; rowStarts: number[]; rowLengths: number[] };
}
function inputProbe(store = fixture()) {
  const input = new BottomInput({ review: store, createReviewScreen: section => new ReviewScreen(store, () => theme, context, section),
    promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as Probe;
  probe.active = true;
  probe.render = () => {};
  return { input, probe };
}

test("bottom input: Ctrl+R ed Esc conservano bozza, scroll e run attivo", async () => {
  const { probe } = inputProbe();
  probe.buffer = "messaggio in preparazione";
  probe.cursor = 9;
  probe.scrollOffset = 12;
  probe.running = true;
  probe.runAbort = new AbortController();
  probe.feed("\x12");
  assert.ok(probe.screenVisible);
  probe.feed("\x1b[A\x1b[B");
  probe.feed("\x1b[200~non deve andare nel prompt\x1b[201~");
  probe.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(probe.screen, null);
  assert.equal(probe.buffer, "messaggio in preparazione");
  assert.equal(probe.cursor, 9);
  assert.equal(probe.scrollOffset, 12);
  assert.equal(probe.runAbort.signal.aborted, false);
  probe.scrollOffset = 0;
  probe.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(probe.runAbort.signal.aborted, true);
});

test("Ctrl+O: sceglie il file, apre solo il suo confronto e conserva la bozza", async () => {
  const store = new ReviewStore();
  for (const path of ["src/first.ts", "src/second.ts"]) {
    store.record({ type: "tool_call", call: { type: "tool_call", id: path, name: "edit_file",
      input: { path, old_string: "prima", new_string: Array.from({ length: 150 }, (_, i) => `${path}:riga-${i + 1}`).join("\n") } } });
    store.record({ type: "tool_result", result: { type: "tool_result", callId: path, output: "ok" } });
  }
  const { probe } = inputProbe(store);
  probe.buffer = "bozza in corso"; probe.cursor = 5; probe.scrollOffset = 8;
  probe.running = true; probe.runAbort = new AbortController();
  probe.feed("\x0f");
  assert.ok(probe.screenVisible);
  const render = () => plainText(probe.screen!.render(100, 24).join("\n"));
  assert.match(render(), /Scegli un file · 2 file/);
  probe.feed("\x1b[B");
  probe.feed("\r");
  assert.match(render(), /src\/second.ts:riga-1\b/);
  assert.doesNotMatch(render(), /src\/first.ts:riga-/);
  probe.feed("\x1b[F");
  assert.match(render(), /src\/second.ts:riga-150/);
  probe.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.match(render(), /Scegli un file/);
  probe.feed("\x0f");
  assert.equal(probe.screen, null);
  assert.equal(probe.buffer, "bozza in corso");
  assert.equal(probe.cursor, 5);
  assert.equal(probe.scrollOffset, 8);
  assert.equal(probe.runAbort.signal.aborted, false);
});

test("review file: raggruppa interventi ripetuti e preserva la scelta durante nuovi eventi", () => {
  const store = new ReviewStore();
  const edit = (id: string, path: string) => {
    store.record({ type: "tool_call", call: { type: "tool_call", id, name: "edit_file",
      input: { path, old_string: `prima-${id}`, new_string: `dopo-${id}` } } });
    store.record({ type: "tool_result", result: { type: "tool_result", callId: id, output: "ok" } });
  };
  edit("1", "src/one.ts"); edit("2", "src/two.ts"); edit("3", "src/one.ts");
  const screen = new ReviewScreen(store, () => theme, context, "modifiche");
  assert.match(frame(screen), /Scegli un file · 2 file/);
  assert.match(frame(screen), /2 modifiche/);
  screen.key("/", {}); screen.paste("one.ts"); screen.key("", { name: "return" });
  frame(screen); screen.key("", { name: "return" });
  assert.match(frame(screen), /Modifiche > src\/one.ts/);
  assert.doesNotMatch(frame(screen), /src\/two.ts/);
  assert.match(frame(screen), /Modifica 2\/2/);
  screen.key("", { name: "down" });
  edit("4", "src/one.ts");
  frame(screen); screen.key("", { name: "return" });
  assert.match(frame(screen), /dopo-1/);
  assert.doesNotMatch(frame(screen), /dopo-3|dopo-4/);
  screen.key("", { name: "escape" }); frame(screen);
  screen.key("", { name: "escape" });
  assert.match(frame(screen), /Scegli un file/);
  assert.match(frame(screen), /Cerca: one.ts/);
  assert.match(frame(screen), /3 modifiche/);
});

test("bottom input: /review durante il lavoro apre subito, senza accodare un prompt", () => {
  const { probe } = inputProbe();
  probe.running = true;
  probe.buffer = "/review problemi";
  probe.submit();
  assert.ok(probe.screenVisible);
  assert.equal(probe.queue.length, 0);
  assert.match(plainText(probe.screen!.render(100, 24).join("\n")), /comando 3/);
});

test("bottom input: le richieste di permesso hanno precedenza sulla revisione", () => {
  const { input, probe } = inputProbe();
  input.showReview();
  input.setOverlay(["Consenti la modifica?", "Sì", "No"]);
  assert.equal(probe.screenVisible, false);
  input.setOverlay(null);
  assert.equal(probe.screenVisible, true);
});

test("bottom input: una domanda sospende la revisione e restituisce la bozza", async () => {
  const { input, probe } = inputProbe();
  probe.buffer = "messaggio non ancora inviato";
  probe.cursor = 8;
  input.showReview();
  const answer = input.promptInput("Quale variante preferisci?");
  assert.equal(probe.screenVisible, false);
  probe.feed("variante A\r");
  assert.equal(await answer, "variante A");
  assert.equal(probe.buffer, "messaggio non ancora inviato");
  assert.equal(probe.cursor, 8);
  assert.equal(probe.screenVisible, true);
});

test("bottom input: input lungo e molti collaboratori conservano spazio alla chat", () => {
  const { input, probe } = inputProbe();
  probe.rows = () => 24;
  probe.buffer = "parola ".repeat(500);
  probe.cursor = probe.buffer.length;
  input.setKingdomBoard(Array.from({ length: 30 }, (_, i) => `Collaboratore ${i}`));
  const layout = probe.layout();
  assert.ok(layout.lines.length < 16, "rimane almeno un terzo di schermo per la conversazione");
  assert.ok(layout.cursorRow < layout.lines.length, "il cursore resta visibile");
  const end = layout.rowStarts.at(-1)! + layout.rowLengths.at(-1)!;
  assert.equal(end, probe.buffer.length, "il viewport contiene la fine della bozza");
});
