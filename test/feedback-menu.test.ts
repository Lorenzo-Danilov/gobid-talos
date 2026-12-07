import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { showFeedbackMenu, feedbackUrl } from "../src/tui/feedback-menu.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { InputControl } from "../src/tui/repl.js";

test("feedback URL preserves user-written title and body without collecting conversation data", () => {
  const url = new URL(feedbackUrl("Problema & suggerimento", "Riga uno\nRiga due # prova"));
  assert.equal(url.origin, "https://github.com");
  assert.equal(url.searchParams.get("title"), "Problema & suggerimento");
  assert.equal(url.searchParams.get("body"), "Riga uno\nRiga due # prova");
  assert.equal([...url.searchParams].length, 2);
});

test("feedback composes and previews in panels and opens a draft only after the chosen action", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  let frame: string[] = [];
  const prompts: string[] = [], opened: string[] = [];
  const ctl = { pause() {}, resume() {}, write() { assert.fail("feedback must stay outside chat"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; },
    promptInput: async (_label: string, options: { panelTitle: string }) => { prompts.push(options.panelTitle); return "Il pulsante feedback non funziona\nPassaggi per riprodurre."; },
  } as unknown as InputControl;
  const signal = new AbortController(); t.after(() => signal.abort());
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  const options = { ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: signal.signal,
    open: async (url: string) => { opened.push(url); return opened.length > 1; } };
  const press = async (data: string) => { stdin.emit("data", data); await new Promise(resolve => data === "\x1b" ? setTimeout(resolve, 650) : setImmediate(resolve)); };
  const pending = showFeedbackMenu(options);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(prompts, ["/feedback"]);
  assert.equal(frame.length, 29);
  assert.match(plainText(frame.join("\n")), /Apri segnalazione/);
  await press("\x1b[B"); await press("\r");
  assert.match(plainText(frame.join("\n")), /Passaggi per riprodurre/);
  assert.equal(opened.length, 0);
  await press("\x1b");
  await press("\r");
  assert.equal(opened.length, 1);
  assert.match(plainText(frame.join("\n")), /Impossibile aprire/);
  assert.match(plainText(frame.join("\n")), /github.com/);
  await press("\r");
  await press("\r");
  assert.equal(opened.length, 2);
  assert.equal(new URL(opened[1]!).searchParams.get("body"), "Il pulsante feedback non funziona\nPassaggi per riprodurre.");
  assert.match(plainText(frame.join("\n")), /non è ancora stata pubblicata/);
  await press("\r"); await pending;
  const cancelled = showFeedbackMenu({ ...options, description: "Draft to cancel" });
  await press("\x1b"); await cancelled;
  assert.equal(opened.length, 2);
  let drafted = "";
  const ai = showFeedbackMenu({ ...options, description: "The list does not refresh", draft: async description => {
    drafted = description; return { title: "AI report title", description: "AI report: observed and expected behavior" };
  } });
  for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(drafted, "The list does not refresh");
  assert.match(plainText(frame.join("\n")), /AI report: observed/);
  assert.equal(opened.length, 2, "AI generation never opens or publishes the report");
  await press("\r"); await press("\r");
  assert.equal(new URL(opened[2]!).searchParams.get("title"), "AI report title");
  assert.equal(new URL(opened[2]!).searchParams.get("body"), "AI report: observed and expected behavior");
  await press("\r"); await ai;
  const interrupted = showFeedbackMenu({ ...options, description: "Cancel generation", draft: async (_description, signal) => new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
  }) });
  await press("\x1b"); await interrupted;
  assert.equal(opened.length, 3);
});
