import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { plainText } from "../src/tui/terminal-text.js";

interface Probe {
  running: boolean;
  scrollOffset: number;
  paintedRows: string[];
  lastLayout: { lines: string[] };
  cols(): number;
  rows(): number;
  render(force?: boolean): void;
}

function fixture(t: TestContext) {
  const review = new ReviewStore();
  const ui = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "",
    onSubmit: async () => { await new Promise(() => {}); }, onQuit: () => {} });
  const p = ui as unknown as Probe;
  p.cols = () => 100; p.rows = () => 30;
  const write = stdout.write;
  stdout.write = (() => true) as typeof stdout.write;
  const overrides: [object, PropertyKey, unknown][] = [[BottomInput, "supported", () => true], [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  void ui.start();
  t.after(() => {
    ui.requestQuit(); review.sessions.conversations.reset();
    overrides.forEach(([target, key], i) => { if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key); });
    stdout.write = write;
  });
  return { ui, p };
}

const screen = (p: Probe) => p.paintedRows.map(row => plainText(row)).join("\n");
const live = (p: Probe) => p.lastLayout.lines.map(row => plainText(row)).join("\n");
const streamRows = (count: number) => Array.from({ length: count }, (_, i) => `riga-stream-${i}`);

test("streamed text flows in the chat area instead of a capped live box", t => {
  const { ui, p } = fixture(t);
  p.running = true;
  ui.setStatus("Working");
  ui.setStreamingPreview(streamRows(18));
  p.render(true);
  const painted = screen(p);
  for (let i = 0; i < 18; i++) assert.match(painted, new RegExp(`riga-stream-${i}\\b`), `riga ${i} mancante`);
  assert.doesNotMatch(live(p), /riga-stream/, "the live area above the prompt no longer carries the stream");
  assert.match(live(p), /Working/);
});

test("scrolling up hides the running status and keeps the view still while the stream grows", t => {
  const { ui, p } = fixture(t);
  for (let i = 0; i < 80; i++) ui.write(`storia-${i}`);
  p.running = true;
  ui.setStatus("Working");
  ui.setStreamingPreview(streamRows(5));
  p.render(true);
  p.scrollOffset = 20;
  p.render(true);
  assert.doesNotMatch(live(p), /Working/, "status is not sticky while scrolled");
  assert.match(live(p), /Back to bottom|Torna in fondo/);
  const before = screen(p).split("\n").find(row => /storia-\d+/.test(row));
  ui.setStreamingPreview(streamRows(25));
  p.render(true);
  const after = screen(p).split("\n").find(row => /storia-\d+/.test(row));
  assert.equal(after, before, "the first visible row stays put while streaming");
  p.scrollOffset = 0;
  p.render(true);
  assert.match(live(p), /Working/);
  assert.match(screen(p), /riga-stream-24/);
});
