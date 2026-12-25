import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ComposerHistory } from "../src/tui/composer-history.js";
import { pasteTokenSpanAt, PasteRegistry } from "../src/tui/paste-collapse.js";

interface Probe {
  buffer: string; cursor: number; active: boolean; render(): void; composerSession: string;
  dispatchKey(text: string, key: { name?: string; ctrl?: boolean; shift?: boolean; meta?: boolean }): void;
  handleEscape(params: string, final: string): void;
  handlePaste(text: string): void;
  feed(text: string, flush?: boolean): void;
  setVimKeys(enabled: boolean): void;
  showAgentDirectory(): void;
  promptInput(label: string, options?: { secret?: boolean }): Promise<string | null>;
  readonly vimMode: string | undefined;
}

function probe(extra: object = {}): Probe {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "",
    onSubmit: async () => {}, onQuit: () => {}, ...extra }) as unknown as Probe;
  input.active = true; input.render = () => {};
  return input;
}
const type = (input: Probe, text: string): void => { for (const char of text) input.dispatchKey(char, char === " " ? { name: "space" } : {}); };
const undo = (input: Probe): void => input.dispatchKey("\x1a", { ctrl: true, name: "z" });
const redo = (input: Probe): void => input.dispatchKey("\x19", { ctrl: true, name: "y" });

test("le battute si annullano una parola per volta e si ripetono", () => {
  const input = probe();
  type(input, "ciao bel mondo");
  undo(input); assert.equal(input.buffer, "ciao bel ");
  undo(input); assert.equal(input.buffer, "ciao ");
  redo(input); assert.equal(input.buffer, "ciao bel ");
  input.handleEscape("122;6", "u"); assert.equal(input.buffer, "ciao bel mondo");
  input.handleEscape("122;5", "u"); assert.equal(input.buffer, "ciao bel ");
  type(input, "x"); redo(input); assert.equal(input.buffer, "ciao bel x");
});

test("una pausa separa i gruppi e la cronologia ha un limite", () => {
  let now = 0;
  const history = new ComposerHistory(() => now);
  history.record("a", { text: "", cursor: 0 }, { text: "a", cursor: 1 });
  now = 5000;
  history.record("a", { text: "a", cursor: 1 }, { text: "ab", cursor: 2 });
  assert.equal(history.move("a", { text: "ab", cursor: 2 }, "undo")?.text, "a");
  for (let index = 0; index < 900; index++) { now += 5000; history.record("b", { text: "x".repeat(index), cursor: index }, { text: "x".repeat(index + 1), cursor: index + 1 }); }
  assert.equal(history.move("b", { text: "x".repeat(900), cursor: 900 }, "undo", 900)?.text.length, 400);
});

test("un testo incollato cancellato torna con il suo contenuto", () => {
  const registry = new PasteRegistry(), content = Array.from({ length: 40 }, (_, index) => "riga " + index).join("\n");
  const input = probe({ onPaste: (text: string) => registry.add(text).ref, onBackspaceToken: pasteTokenSpanAt });
  type(input, "vedi "); input.handlePaste(content);
  const token = input.buffer;
  input.dispatchKey("", { name: "backspace" }); assert.equal(input.buffer, "vedi ");
  undo(input);
  assert.equal(input.buffer, token);
  assert.ok(registry.expand(input.buffer).includes(content));
  undo(input); assert.equal(input.buffer, "vedi ");
});

test("dopo l'invio non si torna al messaggio precedente e le chat non si mescolano", () => {
  const input = probe();
  type(input, "primo"); input.dispatchKey("", { name: "return" });
  undo(input); assert.equal(input.buffer, "");
  type(input, "secondo"); input.composerSession = "altra"; input.buffer = ""; input.cursor = 0;
  undo(input); assert.equal(input.buffer, "");
});

test("un testo richiamato si puo' annullare", () => {
  const input = probe();
  type(input, "bozza"); input.buffer = "richiamato"; input.cursor = 10;
  undo(input); assert.equal(input.buffer, "bozza");
  redo(input); assert.equal(input.buffer, "richiamato");
});

test("il testo segreto di un pannello non entra nella cronologia", () => {
  const input = probe();
  type(input, "bozza");
  void input.promptInput("Chiave", { secret: true });
  type(input, "segreto"); undo(input);
  assert.equal(input.buffer, "segreto");
  input.dispatchKey("", { name: "return" });
  assert.equal(input.buffer, "bozza");
  redo(input); assert.equal(input.buffer, "bozza");
  undo(input); assert.equal(input.buffer, "");
});

test("Vim: u annulla l'intero inserimento, U e Ctrl+R ripetono", () => {
  let agents = 0;
  const input = probe(); input.showAgentDirectory = () => { agents++; };
  input.setVimKeys(true);
  type(input, "uno due"); input.feed("\x1b", true);
  assert.equal(input.vimMode, "normal");
  type(input, "A tre"); input.feed("\x1b", true);
  assert.equal(input.buffer, "uno due tre");
  type(input, "u"); assert.equal(input.buffer, "uno due");
  assert.ok(input.cursor < input.buffer.length);
  type(input, "u"); assert.equal(input.buffer, "");
  input.dispatchKey("\x12", { ctrl: true, name: "r" }); assert.equal(input.buffer, "uno due");
  type(input, "U"); assert.equal(input.buffer, "uno due tre");
  type(input, "0x"); assert.equal(input.buffer, "no due tre");
  type(input, "u"); assert.equal(input.buffer, "uno due tre");
  assert.equal(agents, 0);
  type(input, "i"); input.dispatchKey("\x12", { ctrl: true, name: "r" });
  assert.equal(agents, 1);
});
