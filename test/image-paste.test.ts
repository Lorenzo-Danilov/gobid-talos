import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { runClipboardImageHelper } from "../src/tui/clipboard-windows.js";

interface Probe {
  active: boolean;
  buffer: string;
  cursor: number;
  running: boolean;
  runAbort: AbortController;
  captureImage(): Promise<void>;
  feed(text: string): void;
  submit(immediate?: boolean): void;
  dispatch(text: string, immediate: boolean): void;
  render(): void;
  write(text: string): void;
  layout(): { lines: readonly string[] };
  promptInput(label: string): Promise<string | null>;
}

function fixture(capture: () => Promise<string | null>) {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null,
    hint: () => "Invio invia", onSubmit: async () => {}, onQuit: () => {}, onCaptureImage: capture, readClipboard: async () => "",
  }) as unknown as Probe;
  input.active = true;
  input.render = () => {};
  const notices: string[] = [];
  const sent: { text: string; immediate: boolean }[] = [];
  input.write = message => { notices.push(message); };
  input.dispatch = (text, immediate) => { sent.push({ text, immediate }); };
  return { input, notices, sent };
}
const tick = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };

for (const key of ["\x16", "\x1bv", "\x1b[118;5u", "\x1b[27;5;118~", "\x1b[200~\x1b[201~"]) {
  test(`image paste: first shortcut ${JSON.stringify(key)} inserts the attachment`, async () => {
    let calls = 0;
    const { input } = fixture(async () => { calls++; return "img #1"; });
    input.feed(key);
    await tick();
    assert.equal(calls, 1);
    assert.equal(input.buffer, "img #1");
  });
}

test("image paste: a bracketed-paste marker split at any byte is recognized on the first attempt", async () => {
  const paste = "\x1b[200~\x1b[201~";
  for (let cut = 1; cut < paste.length; cut++) {
    const { input } = fixture(async () => "img #1");
    input.feed(paste.slice(0, cut));
    input.feed(paste.slice(cut));
    await tick();
    assert.equal(input.buffer, "img #1", `split at byte ${cut}`);
  }
});

test("text paste: split markers preserve text and never trigger an image capture or submit", async () => {
  let captures = 0;
  const { input, sent } = fixture(async () => { captures++; return "img #1"; });
  for (const chunk of ["\x1b", "[20", "0~", "prima\nseconda", "\x1b[20", "1~"]) input.feed(chunk);
  await tick();
  assert.equal(input.buffer, "prima seconda");
  assert.equal(captures, 0);
  assert.deepEqual(sent, []);
});

test("a standalone Esc still stops a running agent after escape disambiguation", async () => {
  const { input } = fixture(async () => null);
  input.running = true;
  input.runAbort = new AbortController();
  input.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(input.runAbort.signal.aborted, true);
});

test("repeated paste while the helper is busy reads once, stays editable, and shows transient feedback", async () => {
  let finish!: (text: string) => void;
  let calls = 0;
  const { input } = fixture(() => { calls++; return new Promise(resolve => { finish = resolve; }); });
  const pending = input.captureImage();
  assert.match(input.layout().lines.join("\n"), /Lettura immagine dagli appunti/);
  input.feed("\x16\x16\x1bv");
  input.feed("analizza ");
  assert.equal(input.buffer, "analizza ", "the editor is responsive during clipboard reads");
  finish("img #1");
  await pending;
  assert.equal(calls, 1);
  assert.equal(input.buffer, "analizza img #1");
  assert.doesNotMatch(input.layout().lines.join("\n"), /Lettura immagine dagli appunti/);
});

for (const immediate of [false, true]) test(`Enter waits for the image before ${immediate ? "immediate" : "normal"} delivery`, async () => {
  let finish!: (text: string) => void;
  const { input, sent } = fixture(() => new Promise(resolve => { finish = resolve; }));
  input.buffer = "analizza "; input.cursor = input.buffer.length;
  const pending = input.captureImage();
  input.submit(immediate);
  input.submit(immediate);
  assert.deepEqual(sent, []);
  finish("img #1");
  await pending;
  assert.deepEqual(sent, [{ text: "analizza img #1", immediate }]);
});

test("a failed image read keeps the draft and cancels deferred submission", async () => {
  let finish!: (text: null) => void;
  const { input, sent } = fixture(() => new Promise(resolve => { finish = resolve; }));
  input.buffer = "analizza "; input.cursor = input.buffer.length;
  const pending = input.captureImage();
  input.submit();
  finish(null);
  await pending;
  assert.equal(input.buffer, "analizza ");
  assert.deepEqual(sent, []);
});

test("a modal opened and closed during capture does not receive a stale image or deferred send", async () => {
  let finish!: (text: string) => void;
  const { input, sent } = fixture(() => new Promise(resolve => { finish = resolve; }));
  input.buffer = "bozza"; input.cursor = 5;
  const pending = input.captureImage();
  input.submit();
  const question = input.promptInput("Nome?");
  input.feed("risposta"); input.submit();
  assert.equal(await question, "risposta");
  finish("img #1");
  await pending;
  assert.equal(input.buffer, "bozza");
  assert.deepEqual(sent, []);
});

test("clipboard helper streams binary asynchronously and distinguishes missing helper, no image and timeout", async () => {
  const bytes = await runClipboardImageHelper("node", ["-e",
    "process.stdout.write(Buffer.from([137,80,78,71])); setTimeout(()=>process.stdout.write(Buffer.from([13,10,26,10])),80)"], 4_000);
  assert.deepEqual(bytes.bytes, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(bytes.status, 0);
  const empty = await runClipboardImageHelper("node", ["-e", "process.exit(20)"], 4_000);
  assert.equal(empty.status, 20);
  assert.equal(empty.failure, undefined);
  const missing = await runClipboardImageHelper("talos-nonexistent-clipboard-helper", [], 500);
  assert.equal(missing.failure, "unavailable");
  const pending = runClipboardImageHelper("node", ["-e", "setTimeout(()=>{},10000)"], 100);
  let responsive = false;
  await tick(); responsive = true;
  assert.equal((await pending).failure, "timeout");
  assert.equal(responsive, true);
});
