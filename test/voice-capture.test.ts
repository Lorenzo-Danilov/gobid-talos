import { test } from "node:test";
import assert from "node:assert/strict";
import { VoiceCaptureIndicator } from "../src/tui/voice-capture.js";
import { BottomInput } from "../src/tui/bottom-input.js";

const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

test("voice capture pulses while active and stops repainting when it ends", async () => {
  let paints = 0;
  const indicator = new VoiceCaptureIndicator(() => { paints++; }, 5);
  indicator.set(true);
  assert.equal(indicator.active, true);
  assert.match(plain(indicator.placeholder("Ctrl+Space")), /Ctrl\+Space/);
  const first = plain(indicator.placeholder("Ctrl+Space"));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.ok(paints >= 3);
  assert.match(plain(indicator.edge()), /▌/);
  indicator.set(false);
  const after = paints;
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(paints, after);
  assert.ok(first.length > 0);
  indicator.dispose();
});

test("setVoiceCapture toggles safely while the composer is not drawn", () => {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    placeholder: () => "Chiedi a Talos", onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; render(): void; liveLines(): string[] };
  p.active = false; p.buffer = ""; p.cursor = 0;
  input.setVoiceCapture(true, "Ctrl+Space");
  input.setVoiceCapture(false);
});
