import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { echoTyped, instantFrameEnabled, instantFrameScreen, instantPromptLine, paintInstantFrame, takeInstantFrame } from "../src/tui/instant-frame.js";

class FakeInput extends EventEmitter {
  readonly isTTY = true;
  raw: boolean[] = [];
  paused = true;
  unshifted: Buffer[] = [];
  setRawMode(mode: boolean) { this.raw = [...this.raw, mode]; }
  resume() { this.paused = false; }
  pause() { this.paused = true; }
  unshift(chunk: Buffer) { this.unshifted = [...this.unshifted, chunk]; }
}

function fakeOutput() {
  const output = { isTTY: true, columns: 40, rows: 10, text: "", write(chunk: string | Uint8Array) { output.text += String(chunk); return true; } };
  return output;
}

function setup() {
  const stdin = new FakeInput();
  const stdout = fakeOutput();
  const stderr = fakeOutput();
  const exits: number[] = [];
  const exitListeners: (() => void)[] = [];
  const painted = paintInstantFrame({ argv: [], env: {}, cwd: "/home/user/project", stdin, stdout, stderr,
    exit: code => { exits.push(code); }, onExit: listener => { exitListeners.push(listener); } });
  return { stdin, stdout, stderr, exits, exitListeners, painted };
}

test("il frame immediato parte solo in TUI interattiva senza argomenti", () => {
  const stdin = new FakeInput();
  const stdout = fakeOutput();
  assert.equal(instantFrameEnabled([], {}, stdin, stdout), true);
  assert.equal(instantFrameEnabled(["-p", "x"], {}, stdin, stdout), false);
  assert.equal(instantFrameEnabled([], { TALOS_INSTANT_FRAME: "0" }, stdin, stdout), false);
  assert.equal(instantFrameEnabled([], { TALOS_CLASSIC_INPUT: "1" }, stdin, stdout), false);
  assert.equal(instantFrameEnabled([], { TERM: "dumb" }, stdin, stdout), false);
  assert.equal(instantFrameEnabled([], {}, stdin, { ...stdout, isTTY: false }), false);
});

test("l'eco del testo ignora sequenze di escape e gestisce il backspace", () => {
  assert.equal(echoTyped("", "ciao"), "ciao");
  assert.equal(echoTyped("ciao", "\x7f\x7f"), "ci");
  assert.equal(echoTyped("", "a\x1b[Ab\x1b]11;rgb:0/0/0\x07c"), "abc");
  assert.equal(echoTyped("", "\x1b[200~incollato\x1b[201~"), "incollato");
  assert.equal(echoTyped("è", "\x7f"), "");
});

test("schermata e riga di prompt stanno nella larghezza del terminale", () => {
  const screen = instantFrameScreen("/tmp/progetto", 10, 40);
  assert.match(screen, /GOBIDGROUP TALOS \u00b7 progetto/);
  assert.match(screen, /\x1b\[\?1049h/);
  assert.equal(instantPromptLine(10, 8, "abcdefghij"), "\x1b[9;1H\x1b[2K\u203a fghij");
});

test("i tasti premuti durante l'avvio tornano in stdin al passaggio alla TUI", () => {
  const { stdin, stdout, painted } = setup();
  assert.equal(painted, true);
  assert.equal(stdin.paused, false);
  stdin.emit("data", Buffer.from("ciao"));
  assert.match(stdout.text, /\u203a ciao$/);
  assert.equal(takeInstantFrame(), true);
  assert.equal(Buffer.concat(stdin.unshifted).toString(), "ciao");
  assert.equal(stdin.listenerCount("data"), 0);
  assert.equal(stdin.paused, true);
  assert.doesNotMatch(stdout.text, /\x1b\[\?1049l/);
  assert.equal(takeInstantFrame(), false);
});

test("una scrittura esterna lascia lo schermo alternativo prima di stampare", () => {
  const { stdin, stdout, stderr } = setup();
  stderr.write("errore\n");
  assert.match(stdout.text, /\x1b\[\?1049l$/);
  assert.equal(stderr.text, "errore\n");
  assert.deepEqual(stdin.raw, [true, false]);
  stdout.write("dopo");
  assert.match(stdout.text, /dopo$/);
  assert.equal(takeInstantFrame(), false);
});

test("Ctrl+C durante l'avvio ripristina il terminale ed esce", () => {
  const { stdin, stdout, exits } = setup();
  stdin.emit("data", Buffer.from([3]));
  assert.deepEqual(exits, [130]);
  assert.match(stdout.text, /\x1b\[\?1049l$/);
  assert.equal(takeInstantFrame(), false);
});

test("all'uscita del processo il terminale viene ripristinato", () => {
  const { stdout, exitListeners } = setup();
  for (const listener of exitListeners) listener();
  assert.match(stdout.text, /\x1b\[\?1049l$/);
  assert.equal(takeInstantFrame(), false);
});
