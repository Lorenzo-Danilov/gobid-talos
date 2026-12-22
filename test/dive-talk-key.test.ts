import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";

test("Ctrl+Space, legacy or kitty encoded, reaches the Dive push to talk key without typing", () => {
  let presses = 0;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onVoiceKey: () => { presses++; return true; }, onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; render(): void; feed(s: string): void };
  p.active = true; p.render = () => {}; p.buffer = ""; p.cursor = 0;
  p.feed("\x00");
  p.feed("\x1b[32;5u");
  p.feed(" ");
  assert.equal(presses, 2);
  assert.equal(p.buffer, " ");
});
