import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";

test("right click pastes once, never submits, and discards a clipboard result for an obsolete draft", async () => {
  let resolve!: (value: string) => void;
  let reads = 0;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    readClipboard: () => { reads++; return new Promise<string>(r => { resolve = r; }); },
    onSubmit: async () => { throw new Error("paste must not send"); }, onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; inputGeneration: number;
    render(): void; handleMouse(button: number, x: number, y: number, press: boolean): void };
  p.active = true; p.render = () => {}; p.buffer = "a"; p.cursor = 1;
  p.handleMouse(2, 1, 1, true); p.handleMouse(2, 1, 1, false); p.handleMouse(2, 1, 1, true);
  assert.equal(reads, 1);
  resolve("copied\ntext"); await new Promise(r => setImmediate(r));
  assert.equal(p.buffer, "acopied text");
  p.handleMouse(2, 1, 1, true);
  p.inputGeneration++; p.buffer = "other draft";
  resolve("stale"); await new Promise(r => setImmediate(r));
  assert.equal(p.buffer, "other draft");
});

function harness(clip: () => Promise<string>) {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    readClipboard: clip, onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; render(): void; feed(s: string): void;
    handleMouse(button: number, x: number, y: number, press: boolean): void };
  p.active = true; p.render = () => {}; p.buffer = ""; p.cursor = 0;
  return p;
}
const tick = () => new Promise(r => setImmediate(r));

test("right click: terminal paste after the clipboard read is not inserted twice", async () => {
  const p = harness(async () => "ciao");
  p.handleMouse(2, 1, 1, true); await tick();
  p.feed("\x1b[200~ciao\x1b[201~");
  assert.equal(p.buffer, "ciao");
});

test("right click: terminal paste before the clipboard read wins", async () => {
  let resolve!: (v: string) => void;
  const p = harness(() => new Promise<string>(r => { resolve = r; }));
  p.handleMouse(2, 1, 1, true);
  p.feed("\x1b[200~ciao\x1b[201~");
  resolve("ciao"); await tick();
  assert.equal(p.buffer, "ciao");
  const q = harness(async () => "ciao");
  q.feed("\x1b[200~ciao\x1b[201~"); q.handleMouse(2, 1, 1, true); await tick();
  assert.equal(q.buffer, "ciao");
});

test("ordinary pastes still work twice in a row", async () => {
  const p = harness(async () => "x");
  p.feed("\x1b[200~ab\x1b[201~"); p.feed("\x1b[200~ab\x1b[201~");
  assert.equal(p.buffer, "abab");
});
