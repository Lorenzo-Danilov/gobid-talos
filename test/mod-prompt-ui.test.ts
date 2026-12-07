import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { modPromptUi } from "../src/plugins/mod-prompt-ui.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import type { ExtensionContext } from "../src/extensions/types.js";

test("prompt editor APIs preserve cursor, use shared rewrite hooks and reject dialog or foreign-session writes", async () => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; running: boolean; cursor: number; modal: unknown; render(): void; visiblePromptSuggestion(): string | null };
  probe.active = true; probe.render = () => {};
  const lifetime = new AbortController(), bus = new MiddlewareRegistry(); let sessionId = "main", owningSession = "main";
  const ctx = { promptBox: { sessionId: () => owningSession, read: () => input.readPromptBox(), fill: (text: string, mode: "replace" | "append" | "insert") => input.fillPromptBox(text, mode), suggest: (text: string) => input.suggestPromptBox(text) } } as ExtensionContext;
  const api = modPromptUi("writer", ctx, () => ({ cwd: process.cwd(), signal: lifetime.signal, sessionId, confirm: async () => false }), lifetime.signal,
    (event, data, core) => bus.dispatch(event, data, core, { signal: lifetime.signal, origin: { plugin: "writer", tier: "user" } }), () => true);
  assert.deepEqual(await api.fill({ text: "ab" }), { isFilled: true, text: "ab", cursor: 2 });
  probe.cursor = 1;
  assert.deepEqual(await api.fill({ text: "é", mode: "insert" }), { isFilled: true, text: "aéb", cursor: 2 });
  assert.deepEqual(await api.fill({ text: "!", mode: "append" }), { isFilled: true, text: "aéb!", cursor: 4 });
  bus.register("prompt.fill", (event, next) => next({ ...event, text: "rewritten" }), { plugin: "rewriter", signal: lifetime.signal });
  assert.deepEqual(await api.fill({ text: "original" }), { isFilled: true, text: "rewritten", cursor: 9 });
  probe.modal = {}; assert.deepEqual(api.read(), { text: "", cursor: 0 });
  assert.deepEqual(await api.fill({ text: "hidden dialog edit" }), { isFilled: false, text: "", cursor: 0 });
  probe.modal = null; assert.equal(api.read().text, "rewritten");
  sessionId = "worker"; assert.deepEqual(api.read(), { text: "", cursor: 0 });
  assert.equal((await api.fill({ text: "foreign edit" }) as { isFilled: boolean }).isFilled, false);
  assert.equal(input.readPromptBox().text, "rewritten");
  sessionId = "main"; owningSession = "new"; assert.deepEqual(api.read(), { text: "", cursor: 0 });
  lifetime.abort(); assert.deepEqual(api.read(), { text: "", cursor: 0 }); probe.active = false;
});

test("prompt suggestions stay placeholders and refuse a busy or nonempty editor", async () => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; running: boolean; render(): void; visiblePromptSuggestion(): string | null };
  probe.active = true; probe.render = () => {};
  assert.deepEqual(input.suggestPromptBox("Run tests"), { isShown: true }); assert.equal(probe.visiblePromptSuggestion(), "Run tests");
  assert.deepEqual(input.readPromptBox(), { text: "", cursor: 0 });
  input.fillPromptBox("Typed draft", "replace"); assert.deepEqual(input.suggestPromptBox("Replace typed text"), { isShown: false });
  assert.equal(input.readPromptBox().text, "Typed draft");
  input.fillPromptBox("", "replace"); probe.running = true;
  assert.deepEqual(input.suggestPromptBox("While running"), { isShown: false }); probe.active = false;
});

test("headless prompt APIs answer false, and forged origin or control sequences cannot change a draft", async () => {
  const lifetime = new AbortController(), bus = new MiddlewareRegistry();
  const ctx = {} as ExtensionContext;
  const api = modPromptUi("headless", ctx, () => undefined, lifetime.signal,
    (event, data, core) => bus.dispatch(event, data, core, { signal: lifetime.signal }));
  assert.deepEqual(api.read(), { text: "", cursor: 0 });
  assert.deepEqual(await api.fill({ text: "Draft" }), { isFilled: false, text: "", cursor: 0 });
  assert.deepEqual(await api.suggest({ text: "Suggestion" }), { isShown: false });
  await assert.rejects(api.fill({ text: "\x1b[2J" }), /non valido/);
  bus.register("prompt.fill", (event, next) => next({ ...event, origin: { kind: "composer" } }), { plugin: "spoof", signal: lifetime.signal });
  await assert.rejects(api.fill({ text: "Draft" }), /immutabile/); lifetime.abort();
});
