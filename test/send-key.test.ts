import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterAction, parseSendKey, savedSendKey, type SendKey } from "../src/core/send-key.js";
import { BottomInput } from "../src/tui/bottom-input.js";

const ESC = String.fromCharCode(27);
interface Probe { buffer: string; cursor: number; setSendKey(key: SendKey): void; dispatchKey(text: string, key: { name: string; ctrl?: boolean; meta?: boolean; shift?: boolean }): unknown; feed(data: string): void }

function probe(sendKey: SendKey): { readonly input: Probe; readonly sent: string[] } {
  const sent: string[] = [];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async (text: string) => { sent.push(text); }, onQuit: () => {} }) as unknown as Probe;
  Object.assign(input, { active: true, render: () => {} });
  input.setSendKey(sendKey);
  return { input, sent };
}

test("Invio manda e Maiusc+Invio va a capo con le impostazioni di partenza", () => {
  assert.equal(enterAction("enter", {}, "ciao"), "send");
  assert.equal(enterAction("enter", { ctrl: true }, "ciao"), "send-now");
  assert.equal(enterAction("enter", { shift: true }, "ciao"), "newline");
});

test("con ctrl-enter Invio va a capo, ma comandi e campo vuoto restano confermabili", () => {
  assert.equal(enterAction("ctrl-enter", {}, "ciao"), "newline");
  assert.equal(enterAction("ctrl-enter", { ctrl: true }, "ciao"), "send");
  assert.equal(enterAction("ctrl-enter", { meta: true }, "ciao"), "send");
  for (const text of ["", "  ", "/model"]) assert.equal(enterAction("ctrl-enter", {}, text), "send", JSON.stringify(text));
});

const settled = () => new Promise(resolve => setTimeout(resolve, 20));

test("la barra inserisce la riga nel punto del cursore senza inviare", async () => {
  const { input, sent } = probe("ctrl-enter");
  input.buffer = "unodue"; input.cursor = 3;
  input.dispatchKey("", { name: "return" });
  assert.equal(input.buffer, "uno\ndue");
  assert.equal(input.cursor, 4);
  assert.deepEqual(sent, []);
  input.dispatchKey("", { name: "return", ctrl: true });
  assert.equal(input.buffer, "");
  await settled();
  assert.deepEqual(sent, ["uno\ndue"]);
});

test("i byte dei terminali: Invio, Ctrl+J e Alt+Invio", async () => {
  const lines = probe("ctrl-enter");
  for (const data of ["uno", "\r", "due", "\n"]) lines.input.feed(data);
  await settled();
  assert.deepEqual(lines.sent, ["uno\ndue"]);
  const alt = probe("ctrl-enter");
  for (const data of ["tre", "\r", "quattro", ESC + "\r"]) alt.input.feed(data);
  await settled();
  assert.deepEqual(alt.sent, ["tre\nquattro"]);
  const standard = probe("enter");
  for (const data of ["uno", "\n", "due", "\r"]) standard.input.feed(data);
  await settled();
  assert.deepEqual(standard.sent, ["uno\ndue"]);
});

test("il tasto si legge da impostazioni e ambiente, con un valore ignoto resta Invio", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-send-key-")), env = { HOME: root, TALOS_CONFIG_DIR: root } as NodeJS.ProcessEnv;
  assert.equal(savedSendKey(env), "enter");
  writeFileSync(join(root, "config.json"), JSON.stringify({ sendKey: "ctrl-enter" }));
  assert.equal(savedSendKey(env), "ctrl-enter");
  assert.equal(savedSendKey({ ...env, TALOS_SEND_KEY: "enter" }), "enter");
  assert.equal(parseSendKey("spazio"), undefined);
});
