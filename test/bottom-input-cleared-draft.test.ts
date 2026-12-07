import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";

interface Probe {
  buffer: string;
  cursor: number;
  readonly history: string[];
  onCtrlC(): void;
  restoreClearedDraft(): boolean;
  historyPrev(): void;
  cancelCtrlC(): void;
}

const probe = (): Probe => new BottomInput({
  promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "",
  onSubmit: async () => {}, onQuit: () => {},
}) as unknown as Probe;

test("la bozza svuotata con il doppio Ctrl+C torna con freccia su sul prompt vuoto", () => {
  const input = probe();
  input.buffer = "testo lungo da non perdere"; input.cursor = 5;
  input.onCtrlC(); input.onCtrlC();
  assert.equal(input.buffer, "");
  input.historyPrev();
  assert.equal(input.buffer, "testo lungo da non perdere");
  assert.equal(input.cursor, 5);
  assert.equal(input.restoreClearedDraft(), false);
  input.cancelCtrlC();
});

test("se nel frattempo si e' scritto altro la bozza non sovrascrive il prompt", () => {
  const input = probe();
  input.buffer = "vecchia"; input.onCtrlC(); input.onCtrlC();
  input.buffer = "nuova";
  assert.equal(input.restoreClearedDraft(), false);
  assert.equal(input.buffer, "nuova");
  input.cancelCtrlC();
});
