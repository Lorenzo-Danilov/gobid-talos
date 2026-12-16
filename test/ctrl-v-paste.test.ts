import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { WINDOWS_CLIPBOARD_SCRIPT } from "../src/tui/clipboard-windows.js";

function harness(clip: () => Promise<string | null>) {
  let captures = 0;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    readClipboard: clip as () => Promise<string>, onCaptureImage: () => { captures++; return "[Image #1]"; },
    onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; render(): void; feed(s: string): void };
  p.active = true; p.render = () => {}; p.buffer = ""; p.cursor = 0;
  return { p, captures: () => captures };
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };

test("Ctrl+V with text in the clipboard pastes the text without looking for an image", async () => {
  const h = harness(async () => "testo\nincollato");
  h.p.feed("\x16"); await settle();
  assert.equal(h.p.buffer, "testo incollato");
  assert.equal(h.captures(), 0);
});

test("Ctrl+V looks for an image only when the clipboard has no text", async () => {
  const empty = harness(async () => "");
  empty.p.feed("\x16"); await settle();
  assert.equal(empty.captures(), 1);
  assert.equal(empty.p.buffer, "[Image #1]");
  const unavailable = harness(async () => null);
  unavailable.p.feed("\x16"); await settle();
  assert.equal(unavailable.captures(), 1);
});

test("Ctrl+V followed by the terminal's own paste inserts the text once", async () => {
  let resolve!: (value: string) => void;
  const h = harness(() => new Promise<string>(r => { resolve = r; }));
  h.p.feed("\x16");
  h.p.feed("\x1b[200~ciao\x1b[201~");
  resolve("ciao"); await settle();
  assert.equal(h.p.buffer, "ciao");
  assert.equal(h.captures(), 0);
});

test("the Windows clipboard script stops at once when the clipboard holds only text", () => {
  const early = WINDOWS_CLIPBOARD_SCRIPT.indexOf("UnicodeText, $true)) { exit 20 }");
  assert.ok(early > 0 && early < WINDOWS_CLIPBOARD_SCRIPT.indexOf("Start-Sleep"));
});
