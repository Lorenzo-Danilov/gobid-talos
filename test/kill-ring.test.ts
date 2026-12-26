import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";

function field(t: TestContext, extra: object = {}) {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {}, ...extra });
  const probe = input as unknown as { active: boolean; render(): void; feed(text: string): void; buffer: string; cursor: number; ask?: unknown };
  probe.active = true; probe.render = () => {};
  t.after(() => { probe.active = false; });
  return Object.assign(probe, { input });
}

test("Alt+Y puts back the text cut with Ctrl+K, Ctrl+U and Ctrl+W", t => {
  const probe = field(t);
  probe.feed("uno due tre"); probe.feed("\x17"); assert.equal(probe.buffer, "uno due");
  probe.feed("\x17"); assert.equal(probe.buffer, "uno"); probe.feed("\x1by"); assert.equal(probe.buffer, "uno due tre");
  probe.feed("\x15"); assert.equal(probe.buffer, ""); probe.feed("\x1by"); probe.feed("\x1by"); assert.equal(probe.buffer, "uno due treuno due tre");
  probe.feed("\x01"); probe.feed("\x1b[C"); probe.feed("\x0b"); assert.equal(probe.buffer, "u"); probe.feed("\x15"); probe.feed("\x1by");
  assert.equal(probe.buffer, "uno due treuno due tre");
  probe.feed("\x1a"); assert.equal(probe.buffer, "");
});

test("cutting nothing keeps the previous text and a hidden answer is never kept", async t => {
  const probe = field(t);
  probe.feed("frase"); probe.feed("\x15"); probe.feed("\x15"); probe.feed("\x0b"); probe.feed("\x1by"); assert.equal(probe.buffer, "frase");
  const answer = probe.input.promptInput("Chiave", { secret: true });
  probe.feed("segreto"); probe.feed("\x15"); probe.feed("\x1b"); probe.feed("\x1b"); await Promise.race([answer, new Promise(done => setTimeout(done, 300))]);
  probe.feed("\x1by"); assert.doesNotMatch(probe.buffer, /segreto/);
});
