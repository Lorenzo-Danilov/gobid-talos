import test from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";

const notice = "Limite sessione di 5 ore raggiunto · reset alle 19:10 (Europe/Rome) · riprendo automaticamente al reset · Esc per annullare";

test("quota wait suppresses renaming and no longer renders the warning under input", () => {
  const input = new BottomInput({
    promptText: () => ">", footerLines: () => [], belowInputLines: () => ["usage footer"],
    currentModel: () => "claude-code/sonnet",
    completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {},
  });
  const probe = input as unknown as { layout(): { lines: string[] } };
  try {
    input.setSessionNaming("start", "fallback");
    input.setStatus(notice);
    input.setSessionNaming("end", "fallback");
    const lines = probe.layout().lines.join("\n");
    assert.ok(!lines.includes("Do un titolo alla chat"));
    assert.ok(!lines.includes("19:10"));
    assert.ok(lines.includes("usage footer"));
  } finally { input.setStatus(null); }
});
