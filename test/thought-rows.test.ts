import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentEvent } from "../src/core/types.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { operationRow } from "../src/tui/shell-mode.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { pastThoughts, thoughtLine } from "../src/tui/thought-rows.js";
import type { TranscriptVerbosity } from "../src/tui/transcript-verbosity.js";

const plain = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
const paint = { muted: (text: string) => text, accent: (text: string) => text, more: "▸" };

function chat(level: TranscriptVerbosity = "low") {
  const language = getLanguage(); setLanguage("it");
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {}, verbosity: () => level,
    operationRow: (state: string, label: string, width: number, old: boolean, trailing: string) => operationRow(label, state === "ok" ? "success" : state === "error" ? "failure" : "running", width, plain, old, trailing) } as ConstructorParameters<typeof BottomInput>[0]);
  const p = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; renderedLogRevision: number; cols(): number; rows(): number; render(): void; renderedLog(): readonly string[]; paint(rows: readonly string[]): void; feed(text: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 100; p.rows = () => 60; p.paint = rows => { p.paintedRows = rows; };
  const sink = makeSink(plain, () => 100, process.cwd(), {}, input);
  const send = (event: AgentEvent): void => { review.record(event); sink(event); };
  let count = 0;
  const run = (description: string, name = "bash", args: Record<string, unknown> = { command: "x", description }, output = "uno\ndue"): void => {
    const id = "c" + count++;
    send({ type: "tool_call", call: { type: "tool_call", id, name, input: args } }); send({ type: "tool_result", result: { type: "tool_result", callId: id, output } });
  };
  const rows = (): string[] => { p.render(); return p.renderedLog().map(row => plainText(row).trimEnd()); };
  return { send, run, rows, think: (delta: string) => send({ type: "reasoning", delta }), turn: (active: boolean) => input.setTurnActive(active),
    click: (pattern: RegExp) => { p.render(); const row = p.paintedRows.findIndex(line => pattern.test(plainText(line))) + 1; assert.ok(row, String(pattern)); p.feed(`\x1b[<0;6;${row}M\x1b[<0;6;${row}m`); },
    fresh: () => { p.renderedLogRevision = -1; return p.renderedLog().map(row => plainText(row).trimEnd()); },
    close: () => { input.setStatus(null); p.active = false; sink.close(); setLanguage(language); } };
}

test("while working there is one reasoning at a time and everything takes one row", () => {
  const f = chat();
  try {
    f.turn(true); f.send({ type: "text", delta: "Controllo." });
    f.think("Prima idea da valutare."); f.run("Passo uno");
    f.think("Seconda idea, molto diversa."); f.run("Passo due"); f.run("Passo tre");
    f.think("Terza idea, quella buona."); f.run("Passo quattro");
    assert.deepEqual(f.rows().slice(f.rows().findIndex(row => /Controllo/.test(row))), [" Controllo.", "", " ✓ Passo uno", " ✓ Passo due", " ✓ Passo tre", " ✻  Ragionamento · Terza idea, quella buona.", " ✓ Passo quattro"]);
    assert.deepEqual(f.rows(), f.fresh());
  } finally { f.close(); }
});

test("at the end the steps around past reasoning share a row", () => {
  const f = chat();
  try {
    f.turn(true);
    f.think("Prima."); f.run("Passo uno"); f.think("Seconda."); f.run("Passo due"); f.think("Terza.");
    f.send({ type: "text", delta: "Fatto." }); f.send({ type: "done" }); f.turn(false);
    const text = f.rows().join("\n");
    assert.match(text, / ▸ Passo uno · Passo due\n ✻ {2}Ragionamento · Terza\.\n/); assert.doesNotMatch(text, /Prima|Seconda/);
  } finally { f.close(); }
});

test("a click on the reasoning brings back the whole text and the earlier ones", () => {
  const f = chat();
  try {
    f.turn(true); f.think("Prima idea."); f.run("Passo uno");
    f.think(Array.from({ length: 6 }, (_, index) => `riga ${index + 1}`).join("\n")); f.run("Passo due");
    assert.match(f.rows().join("\n"), /Ragionamento · riga 1 riga 2 riga 3 ▸/); assert.doesNotMatch(f.rows().join("\n"), /riga 6|Prima idea/);
    f.click(/✻/); assert.match(f.rows().join("\n"), /riga 6/); assert.match(f.rows().join("\n"), /Prima idea/);
    f.click(/✻ +Ragionamento$/); assert.doesNotMatch(f.rows().join("\n"), /riga 6|Prima idea/);
  } finally { f.close(); }
});

test("file changes keep their preview and every request keeps its own reasoning", () => {
  const f = chat();
  try {
    f.send({ type: "user_message", text: "prima domanda" } as unknown as AgentEvent);
    f.turn(true); f.think("Prima.");
    f.run("", "write_file", { path: "/tmp/talos-test-thought-rows-unwritten.ts", content: "const a = 1;\nconst b = 2;\n" }, "scritto: file");
    f.think("Seconda."); f.run("Passo due");
    const text = f.rows().join("\n");
    assert.match(text, /talos-test-thought-rows-unwritten\.ts/); assert.match(text, /const b = 2;/); assert.equal(text.match(/✻/g)?.length, 1);
  } finally { f.close(); }
});

test("the sentences written between two steps are divided, the final answer is not", () => {
  const f = chat(), note = "Parto dalla cartella e guardo quali file ci sono prima di toccare qualcosa. Poi leggo il codice vicino e preparo la modifica.";
  try {
    f.turn(true); f.send({ type: "text", delta: note }); f.run("Passo uno"); f.send({ type: "text", delta: note }); f.send({ type: "done" } as AgentEvent);
    const rows = f.rows(), first = rows.indexOf(" Parto dalla cartella e guardo quali file ci sono prima di toccare qualcosa.");
    assert.equal(rows[first + 1], " Poi leggo il codice vicino e preparo la modifica.");
    assert.match(rows.slice(first + 2).join("\n"), /qualcosa\. Poi leggo/);
  } finally { f.close(); }
});

test("group titles are not repeated above the rows that already say it", () => {
  const f = chat();
  try {
    f.turn(true); f.run("Passo uno"); f.run("", "memory_read", { name: "nota" }, "# nota\ndescription: x"); f.run("", "read_file", { path: "a.ts" }, "uno"); f.run("Passo due");
    const rows = f.rows().filter(row => row.trim()), text = rows.join("\n");
    assert.doesNotMatch(text, /Memorie ·|Esplora/); assert.equal(rows.length, 4, text);
  } finally { f.close(); }
});

test("a command left in background is never told as still running", () => {
  const f = chat();
  try {
    f.turn(true); f.run("Passo uno");
    f.run("Attesa lunga", "bash", { command: "sleep 60", description: "Attesa lunga" }, "comando in background [shell3]: sleep 60\nContinua a girare. Limite background: 1800s. Quando termina, leggi l'output con bash_output id=\"shell3\"; interrompilo con process_stop id=\"shell3\".");
    f.run("Passo due");
    const text = f.rows().join("\n");
    assert.match(text, /Attesa lunga · Avviato in background/); assert.doesNotMatch(text, /In esecuzione/);
  } finally { f.close(); }
});

test("other levels keep the reasoning as it was", () => {
  const f = chat("medium");
  try { f.turn(true); f.think("Prima."); f.run("Passo uno"); f.think("Seconda."); f.run("Passo due"); assert.equal(f.rows().join("\n").match(/✻ Ragionamento/g)?.length, 2); } finally { f.close(); }
});

test("the live row follows the current sentence and never leaves the chat", () => {
  setLanguage("it");
  const line = (text: string, columns = 80) => plainText(thoughtLine(" ✽ Ragionamento · in corso", text.split("\n").map(row => " ┊ " + row), columns, paint));
  assert.equal(line("Leggo il file. Poi provo la\nmodifica sul disegno"), " ✽  Ragionamento · Poi provo la modifica sul disegno");
  assert.equal(line("Leggo il file intero. Ora"), " ✽  Ragionamento · Leggo il file intero. Ora");
  assert.equal(line("**Titolo** e `codice` insieme"), " ✽  Ragionamento · Titolo e codice insieme");
  for (const columns of [12, 24, 40]) assert.ok(terminalWidth(line("una frase piuttosto lunga che non puo' stare in poche colonne", columns)) <= columns);
});

test("a finished reasoning shows whole sentences instead of stopping in the middle of a word", () => {
  setLanguage("it");
  const line = (text: string) => plainText(thoughtLine(" ✻ Ragionamento · 2s", text.split("\n").map(row => " ┊ " + row), 70, paint));
  assert.equal(line("Il file c'e' gia'. Resta da contare le righe\ndel testo, che sono tante. Poi rispondo."), " ✻  Ragionamento · 2s · Il file c'e' gia'. ▸");
  assert.equal(line("Il file c'e' gia'. Poi rispondo."), " ✻  Ragionamento · 2s · Il file c'e' gia'. Poi rispondo.");
  assert.match(line("Una sola frase molto lunga che non entra nella riga e quindi si ferma prima"), /… ▸$/);
});

test("an opened reasoning stays and a border keeps the ones before it", () => {
  const fold = (id: number, expanded = false) => ({ id, start: id * 10, end: id * 10 + 3, expanded, summary: " ✻ Ragionamento" });
  assert.deepEqual(pastThoughts([fold(1), fold(2), fold(3)], () => false).map(item => item.id), [2, 1]);
  assert.deepEqual(pastThoughts([fold(1), fold(2, true), fold(3)], () => false).map(item => item.id), [1]);
  assert.deepEqual(pastThoughts([fold(1), fold(2), fold(3, true)], () => false), []);
  assert.deepEqual(pastThoughts([fold(1), fold(2), fold(3)], before => before.id === 2).map(item => item.id), [1]);
});
