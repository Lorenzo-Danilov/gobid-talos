import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { BottomInput } from "../../../src/tui/bottom-input.js";
import { ReviewStore } from "../../../src/tui/review-store.js";
import { makeSink } from "../../../src/tui/repl.js";
import { makeTheme } from "../../../src/tui/branding.js";
import { DEFAULT_UI } from "../../../src/core/config.js";
import { BackgroundManager } from "../../../src/core/background.js";
import { plainText, terminalWidth } from "../../../src/tui/terminal-text.js";
import type { AgentEvent } from "../../../src/core/types.js";

interface Probe { active: boolean; running: boolean; log: string[]; streamingRows: string[]; scrollRenderTimer?: unknown; cols(): number; rows(): number; render(force?: boolean): void }
function fixture(t: TestContext, columns = 100) {
  const review = new ReviewStore();
  const ui = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "",
    onSubmit: async () => { await new Promise(() => {}); }, onQuit: () => {} });
  const p = ui as unknown as Probe;
  p.cols = () => columns; p.rows = () => 30;
  const write = stdout.write;
  let out = ""; let writes = 0;
  stdout.write = ((c: unknown) => { out += String(c); writes++; return true; }) as typeof stdout.write;
  const overrides: [object, PropertyKey, unknown][] = [[BottomInput, "supported", () => true], [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  void ui.start();
  t.after(() => {
    ui.requestQuit(); review.sessions.conversations.reset();
    overrides.forEach(([target, key], i) => { if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key); });
    stdout.write = write;
  });
  const sink = makeSink(makeTheme(DEFAULT_UI), () => columns, process.cwd(), {}, ui);
  return { ui, p, review, sink, get out() { return out; }, get writes() { return writes; }, reset() { out = ""; writes = 0; } };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");

test("anteprima: dopo 'done' non resta appesa", async (t) => {
  const { p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  sink({ type: "text", delta: words(50) });
  await wait(200);
  assert.ok(p.streamingRows.length > 0);
  sink({ type: "done" } as AgentEvent);
  assert.equal(p.streamingRows.length, 0);
});

test("anteprima: dopo 'error' (interruzione a meta') non resta appesa e il testo e' nel log", async (t) => {
  const { p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  sink({ type: "text", delta: "parziale " + words(40) });
  await wait(200);
  sink({ type: "error", message: "Interrotto dall'utente" } as AgentEvent);
  assert.equal(p.streamingRows.length, 0);
  assert.match(plainText(p.log.join("\n")), /w39/);
});

test("anteprima: turn_end senza done/tool_call con testo pendente: l'anteprima resta ma il testo viene perso dal log?", async (t) => {
  const { p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  sink({ type: "text", delta: "ULTIMO-TESTO " + words(20) });
  await wait(200);
  sink({ type: "turn_end", stopReason: "end_turn" } as AgentEvent);
  sink({ type: "turn_start", turn: 2 } as AgentEvent);
  sink({ type: "text", delta: "SECONDO " });
  await wait(200);
  sink({ type: "done" } as AgentEvent);
  const log = plainText(p.log.join("\n"));
  assert.match(log, /ULTIMO-TESTO/);
  assert.match(log, /SECONDO/);
});

test("anteprima: sequenze ANSI/OSC/controllo nel testo del modello non arrivano grezze alla live area", async (t) => {
  const { p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  sink({ type: "text", delta: "ciao \x1b[2J\x1b[H\x1b]0;PWNED\x07 \x1b]8;;http://evil\x07link\x1b]8;;\x07 \x07\x08\r\x00 fine" });
  await wait(200);
  const raw = p.streamingRows.join("\n");
  const stripped = raw.replace(/\x1b\[[0-9;:]*m/g, "");
  assert.equal(/[\x00-\x08\x0b-\x1a\x1c-\x1f\x7f]/.test(stripped) || /\x1b/.test(stripped), false, JSON.stringify(stripped));
});

test("anteprima: riga lunghissima senza spazi (200k) non sfora la larghezza e non e' lenta", async (t) => {
  const { p, sink } = fixture(t, 60);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  const t0 = Date.now();
  sink({ type: "text", delta: "x".repeat(200_000) });
  await wait(250);
  assert.ok(Date.now() - t0 < 3000);
  p.render(true);
  for (const row of p.streamingRows) assert.ok(terminalWidth(row) <= 60, `riga larga ${terminalWidth(row)}`);
});

test("anteprima: emoji/CJK/ZWJ su terminale stretto (12 colonne)", async (t) => {
  const { p, sink } = fixture(t, 12);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  sink({ type: "text", delta: "\u{1F468}\u200D\u{1F469}\u200D\u{1F467} 日本語のテキストを表示 " + "\u{1F600}".repeat(30) + " fine" });
  await wait(250);
  p.render(true);
  assert.ok(p.streamingRows.length > 0);
  for (const row of p.streamingRows) assert.ok(terminalWidth(row) <= 12, `riga larga ${terminalWidth(row)}: ${JSON.stringify(plainText(row))}`);
});

test("anteprima: surrogato spaiato a fine delta non genera U+FFFD / crash", async (t) => {
  const { p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  sink({ type: "text", delta: "ok \ud83d" });
  await wait(200);
  sink({ type: "text", delta: "\ude00 dopo" });
  await wait(200);
  assert.match(plainText(p.streamingRows.join("\n")), /\u{1F600} dopo/u);
});

test("anteprima: markup di tool-call incompleto non deve comparire in chiaro nella live area", async (t) => {
  const { p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  sink({ type: "text", delta: 'Procedo.\n<function_calls>\n<invoke name="bash">\n<parameter name="command">rm -rf x' });
  await wait(250);
  assert.equal(/<invoke|function_calls/.test(plainText(p.streamingRows.join("\n"))), false, plainText(p.streamingRows.join("\n")));
});

test("anteprima: solo markup di tool-call (tutto strippato) lascia la live area vuota dopo il flush", async (t) => {
  const { p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  sink({ type: "text", delta: "<function_calls>\n<invoke name=\"bash\">" });
  await wait(200);
  sink({ type: "text", delta: "</invoke></function_calls>" });
  sink({ type: "tool_call", call: { id: "c", name: "bash", input: { command: "ls" } } } as AgentEvent);
  await wait(250);
  assert.equal(p.streamingRows.length, 0);
});

test("anteprima: testo da 5 MB in delta da 100 KB: aggiornamenti limitati e tempo ragionevole", async (t) => {
  const { p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) sink({ type: "text", delta: ("riga di testo " + i + "\n").repeat(7000) });
  await wait(300);
  assert.ok(Date.now() - t0 < 4000, `lento: ${Date.now() - t0}`);
});

test("anteprima: setStreamingPreview(null) su UI non attiva / dopo quit non lancia ne' disegna", async (t) => {
  const f = fixture(t);
  f.ui.requestQuit();
  await wait(20);
  f.reset();
  assert.doesNotThrow(() => f.ui.setStreamingPreview(["a", "b"]));
  await wait(150);
  assert.equal(f.writes, 0, "nessuna scrittura su stdout dopo l'uscita");
});


test("backgroundChanged: output seguito da state entro la finestra: l'ultimo stato viene disegnato subito e nessun frame ritardato lo sovrascrive con dati vecchi", async (t) => {
  const f = fixture(t);
  const m = new BackgroundManager();
  m.onChange((r) => f.ui.backgroundChanged(r));
  const task = m.createTask("seq");
  m.markDetached(task.id);
  await wait(400);
  let renders = 0;
  const render = f.p.render.bind(f.p);
  f.p.render = (force?: boolean) => { renders++; render(force); };
  m.appendOutput(task.id, "a");
  m.appendOutput(task.id, "b");
  m.finishTask(task.id, "done", 0);
  assert.equal(renders, 1, "state renderizza subito");
  await wait(400);
  assert.equal(renders, 1, "il timer dell'output in coda deve essere stato assorbito dal render di state");
});

test("backgroundChanged: state durante il periodo in cui render() e' sospeso (transcriptBatch) non viene perso", async (t) => {
  const f = fixture(t);
  const ui: any = f.ui;
  ui.transcriptBatch = true;
  let renders = 0;
  const render = f.p.render.bind(f.p);
  f.p.render = (force?: boolean) => { renders++; render(force); };
  f.ui.backgroundChanged("state");
  ui.transcriptBatch = false;
  await wait(400);
  assert.ok(renders >= 1, "state perso: nessun render dopo la fine del batch");
});

test("backgroundChanged: output in coda e poi uscita: il timer non disegna dopo requestQuit", async (t) => {
  const f = fixture(t);
  f.ui.backgroundChanged("output");
  f.ui.requestQuit();
  await wait(30);
  f.reset();
  await wait(400);
  assert.equal(f.writes, 0, "disegno dopo l'uscita");
});

test("backgroundChanged: 'output' richiesto con frame lento non ritarda un frame veloce gia' pendente, e viceversa il lento non e' perso", async (t) => {
  const f = fixture(t);
  await wait(400);
  let renders = 0;
  const render = f.p.render.bind(f.p);
  f.p.render = (force?: boolean) => { renders++; render(force); };
  (f.ui as any).sessionsChanged?.();
  f.ui.backgroundChanged("output");
  await wait(450);
  assert.ok(renders >= 1);
  assert.ok(renders <= 2);
});

test("backgroundChanged: 100k eventi output a raffica: nessun render sincrono e CPU limitata", async (t) => {
  const f = fixture(t);
  await wait(400);
  let renders = 0;
  const render = f.p.render.bind(f.p);
  f.p.render = (force?: boolean) => { renders++; render(force); };
  const t0 = Date.now();
  for (let i = 0; i < 100_000; i++) f.ui.backgroundChanged("output");
  assert.equal(renders, 0);
  assert.ok(Date.now() - t0 < 1500, `lento: ${Date.now() - t0}`);
  await wait(400);
  assert.ok(renders >= 1 && renders <= 4, String(renders));
});
