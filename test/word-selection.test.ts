import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText } from "../src/tui/terminal-text.js";

test("double click highlights and copies a response word while preserving streaming and the input draft", async t => {
  const original = stdout.write;
  stdout.write = (() => true) as typeof stdout.write;
  const copied: string[] = [];
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    copySelection: async text => { copied.push(text); return true; }, onSubmit: async () => {}, onQuit: () => {} });
  const p = ui as unknown as { active: boolean; buffer: string; cursor: number; paintedRows: readonly string[];
    lastInteractionAt: number; cols(): number; rows(): number; feed(text: string): void };
  p.active = true; p.cols = () => 80; p.rows = () => 24; p.buffer = "draft"; p.cursor = 5;
  t.after(() => { ui.requestQuit(); stdout.write = original; });
  ui.write("La cartella contiene i file del progetto.");
  const row = p.paintedRows.findIndex(line => plainText(line).includes("cartella"));
  const x = plainText(p.paintedRows[row]!).indexOf("cartella") + 3;
  const click = `\x1b[<0;${x};${row + 1}M\x1b[<0;${x};${row + 1}m`;
  p.feed(click); p.feed(click);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(copied, ["cartella"]);
  assert.match(p.paintedRows.map(plainText).join("\n"), /(?:Copiati 8 caratteri|Copied 8 characters)/);
  assert.ok(p.paintedRows[row]!.includes("\x1b[7m"));
  assert.equal(p.buffer, "draft"); assert.equal(p.cursor, 5);
  ui.write("Nuova risposta in arrivo.");
  assert.match(p.paintedRows.map(plainText).join("\n"), /Nuova risposta in arrivo/);
  assert.ok(p.paintedRows[row]!.includes("\x1b[7m"));
  p.lastInteractionAt = 0; assert.equal(ui.canIdleCompact(), true);
  p.feed("!");
  assert.equal(p.buffer, "draft!");
  assert.ok(!p.paintedRows[row]!.includes("\x1b[7m"));
});
