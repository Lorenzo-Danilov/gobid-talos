import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { liveCommandAllowed } from "../src/tui/live-command.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { editMessage, editText, editorCommand, editedText, type RunEditor } from "../src/tui/external-editor.js";

const signal = new AbortController().signal;
const fileOf = (args: readonly string[]): string => args.at(-1)!;

test("VISUAL viene prima di EDITOR e può avere argomenti", () => {
  assert.deepEqual(editorCommand({ VISUAL: "code --wait", EDITOR: "vi" }, "/t/M.md", "linux").args, ["-c", 'code --wait "$1"', "sh", "/t/M.md"]);
  assert.match(editorCommand({}, "/t/M.md", "linux").args[1]!, /nano.*vi/);
  assert.deepEqual(editorCommand({}, "C:\\a b\\M.md", "win32"), { command: 'notepad "C:\\a b\\M.md"', args: [], shell: true });
});

test("il testo passa da un file privato che poi sparisce", async () => {
  let path = "";
  const run: RunEditor = async ({ command, args }) => {
    path = fileOf(args);
    assert.equal(readFileSync(path, "utf8"), "bozza");
    if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
    return spawnSync(command, args).status ?? -1;
  };
  assert.equal(await editText("bozza", { EDITOR: "printf ' finita\\n' >>" }, signal, run), "bozza finita");
  assert.equal(existsSync(path), false);
  assert.equal(await editText("bozza", { EDITOR: "false" }, signal, run), null);
  assert.equal(existsSync(path), false);
  assert.equal(editedText("a\r\nb\x1b[31m\n"), "a\nb[31m");
});

function composer() {
  const notices: string[] = [], calls: string[] = [];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {},
    onEditMessage: () => { calls.push("editor"); }, onPromptHistory: () => { calls.push("history"); } });
  const probe = input as unknown as { active: boolean; buffer: string; render(): void; pause(): void; resume(): void; setRoomStatus(text: string): void; dispatchKey(text: string, key: object): void };
  Object.assign(probe, { active: true, render: () => {}, pause: () => { calls.push("pause"); }, resume: () => { calls.push("resume"); }, setRoomStatus: (text: string) => { notices.push(text); } });
  return { input, probe, notices, calls };
}

test("il messaggio torna nel campo, si può annullare e un errore lo lascia com'era", async () => {
  const { input, probe, notices, calls } = composer();
  probe.buffer = "prima";
  await editMessage(input, {}, signal, undefined, async ({ args }) => { writeFileSync(fileOf(args), "prima\ndopo\n"); return 0; });
  assert.equal(probe.buffer, "prima\ndopo");
  assert.deepEqual(calls, ["pause", "resume"]);
  probe.dispatchKey("", { name: "z", ctrl: true });
  assert.equal(probe.buffer, "prima");
  await editMessage(input, {}, signal, undefined, async () => 1);
  await editMessage(input, {}, signal, undefined, async () => { throw new Error("assente"); });
  assert.equal(probe.buffer, "prima");
  assert.equal(notices.length, 2);
  assert.match(notices[1]!, /assente/);
  assert.equal(calls.length, 6);
});

test("i comandi che riempiono il campo valgono anche mentre Talos lavora", () => {
  for (const line of ["/editor", "/editor bozza", "/history login", "/cronologia"]) assert.equal(liveCommandAllowed(line), true, line);
});

test("Ctrl+X Ctrl+E apre l'editor e Alt+R i messaggi già scritti", () => {
  const { probe, calls } = composer();
  probe.dispatchKey("", { name: "e", ctrl: true });
  probe.dispatchKey("", { name: "x", ctrl: true });
  probe.dispatchKey("", { name: "e", ctrl: true });
  probe.dispatchKey("", { name: "r", meta: true });
  assert.deepEqual(calls, ["editor", "history"]);
});
