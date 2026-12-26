import { test } from "node:test";
import assert from "node:assert/strict";
import { copyText } from "../src/tui/clipboard-text.js";
import { clipboardSequence } from "../src/tui/terminal-clipboard.js";

function terminal(isTTY = true) {
  const written: string[] = [];
  return { written, isTTY, write: (text: string) => { written.push(text); } };
}

const encoded = (text: string): string => Buffer.from(text, "utf8").toString("base64");

test("via SSH la copia passa dal terminale e non dai programmi della macchina remota", async () => {
  const screen = terminal(), ran: string[] = [];
  const copied = await copyText("perché no", async command => { ran.push(command.command); return true; }, "darwin", { SSH_TTY: "/dev/pts/1" }, screen);
  assert.equal(copied, true);
  assert.deepEqual(ran, []);
  assert.deepEqual(screen.written, ["\x1b]52;c;" + encoded("perché no") + "\x07"]);
});

test("senza SSH si usano i programmi locali; senza programmi si prova il terminale", async () => {
  const screen = terminal();
  assert.equal(await copyText("ciao", async () => true, "darwin", {}, screen), true);
  assert.equal(await copyText("ciao", async () => false, "darwin", {}, screen), false);
  assert.deepEqual(screen.written, []);
  assert.equal(await copyText("ciao", async () => false, "linux", {}, screen), true);
  assert.equal(screen.written.length, 1);
});

test("fuori da un terminale o con un testo troppo lungo non si scrive niente", async () => {
  const pipe = terminal(false), screen = terminal(), env = { SSH_CONNECTION: "a 1 b 2" };
  assert.equal(await copyText("ciao", async () => false, "linux", env, pipe), false);
  assert.equal(await copyText("x".repeat(80_000), async () => false, "linux", env, screen), false);
  assert.deepEqual([...pipe.written, ...screen.written], []);
});

test("dentro tmux la sequenza parte sia normale sia avvolta, dentro screen no", () => {
  const plain = "\x1b]52;c;" + encoded("ciao") + "\x07";
  assert.equal(clipboardSequence("ciao", { TMUX: "x" }), plain + "\x1bPtmux;\x1b" + plain + "\x1b\\");
  assert.equal(clipboardSequence("ciao", { STY: "x" }), undefined);
});
