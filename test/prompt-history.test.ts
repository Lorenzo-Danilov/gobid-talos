import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";
import type { MenuFrame } from "../src/tui/menu-dialogs.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { pastPrompts, showPromptHistory, writtenPrompt } from "../src/tui/prompt-history.js";
import type { selectOption } from "../src/tui/selector.js";

const user = (text: string, extra: Partial<Message> = {}): Message => ({ role: "user", content: [{ type: "text", text }], ...extra });
const pause = () => new Promise(resolve => setTimeout(resolve, 3));

async function project(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "talos-prompts-")), first = Session.create(dir, "uno"), second = Session.create(dir, "due");
  for (const [session, message] of [[first, user("correggi il login")], [first, { role: "assistant", content: [{ type: "text", text: "fatto" }] }], [second, user("scrivi i test\nper il login")],
    [second, user("dal plugin", { origin: { kind: "plugin", name: "x" }, isMeta: true })], [second, user("correggi il login")]] as [Session, Message][]) { session.append(message); await pause(); }
  return dir;
}

test("ci sono solo i messaggi della persona, una volta sola e dal più recente", async () => {
  assert.deepEqual((await pastPrompts(await project())).map(prompt => prompt.text), ["correggi il login", "scrivi i test\nper il login"]);
  assert.deepEqual(await pastPrompts(join(tmpdir(), "talos-cartella-assente")), []);
  assert.equal(writtenPrompt({ role: "user", content: [{ type: "tool_result", callId: "a", output: "x", isError: false }, { type: "text", text: "y" }] }), "");
  assert.equal(writtenPrompt({ role: "user", content: [{ type: "text", text: "guarda [Image #1] (file: a.png) qui" }, { type: "image", mime: "image/png", data: "" }] }), "guarda qui");
});

test("la scelta riempie il campo senza inviare; Esc non lo tocca", async () => {
  const dir = await project(), filled: string[] = [], labels: string[] = [];
  const ctl = { composerText: () => "", replaceComposer: (text: string) => { filled.push(text); return true; } };
  const pick = (index: number | null) => (async (options: { options: readonly { label: string }[] }) => {
    labels.push(...options.options.map(option => option.label));
    return index === null ? null : options.options[index];
  }) as unknown as typeof selectOption;
  const frame = { signal: new AbortController().signal } as unknown as MenuFrame;
  await showPromptHistory(ctl, frame, dir, "TEST", pick(0));
  assert.deepEqual(filled, ["scrivi i test\nper il login"]);
  assert.deepEqual(labels, ["scrivi i test per il login"]);
  await showPromptHistory(ctl, frame, dir, "", pick(null));
  assert.equal(filled.length, 1);
});

test("il campo si riempie anche se il pannello si chiude un attimo dopo la scelta", async () => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; buffer: string; render(): void };
  Object.assign(probe, { active: true, render: () => {} });
  const choose = (async (options: { options: readonly unknown[] }) => { input.setOverlay(["elenco"]); setImmediate(() => input.setOverlay(null)); return options.options[0]; }) as unknown as typeof selectOption;
  await showPromptHistory(input, { signal: new AbortController().signal } as unknown as MenuFrame, await project(), "", choose);
  assert.equal(probe.buffer, "correggi il login");
});
